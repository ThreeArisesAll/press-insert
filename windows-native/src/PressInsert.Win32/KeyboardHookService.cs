using System.Runtime.InteropServices;
using System.Threading.Channels;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;

namespace PressInsert.Win32;

/// <summary>
/// Low-level <c>WH_KEYBOARD_LL</c> hook listener for Direct Insert triggers (<c>*-</c>, <c>--</c>, <c>=-</c>).
/// Keeps the native callback strictly sub-millisecond with a GC-pinned delegate, filters injected events,
/// tracks foreground window changes and 8-second idle resets, swallows <c>Enter</c> on match, and dispatches
/// trigger events asynchronously on a dedicated worker loop.
/// </summary>
public sealed class KeyboardHookService : IKeyboardHookService
{
    private readonly IRapidExpressionParser _parser;
    private readonly TimeSpan _idleResetTimeout;
    private readonly uint _ownProcessId = (uint)Environment.ProcessId;
    private readonly NativeMethods.LowLevelKeyboardProc _hookProcDelegate;
    private readonly object _lifecycleSync = new();
    private readonly object _bufferSync = new();

    private Channel<DirectTriggerDetectedEventArgs>? _dispatchChannel;
    private Task? _dispatchWorker;
    private Thread? _hookThread;
    private uint _hookThreadId;
    private volatile bool _isInstalled;
    private int _suspendRefCount;
    private bool _disposed;

    private string _buffer = string.Empty;
    private nint _lastForegroundHwnd;
    private DateTimeOffset? _lastInputAt;

    // Real-time FIFO modifier state tracked directly from WH_KEYBOARD_LL KEYDOWN/KEYUP stream.
    // Necessary on Windows because WH_KEYBOARD_LL fires BEFORE the kernel updates GetAsyncKeyState,
    // so rapid/injected shifted symbols (*, +, _) can otherwise miss Shift state.
    private bool _lShiftDown;
    private bool _rShiftDown;
    private bool _lCtrlDown;
    private bool _rCtrlDown;
    private bool _lAltDown;
    private bool _rAltDown;
    private bool _lWinDown;
    private bool _rWinDown;
    private bool _modifierStreamSeen;
    private long _lastModifierEventTickMs;

    public bool IsInstalled => _isInstalled;
    public bool AllowInjectedEvents { get; set; }

    public event EventHandler<DirectTriggerDetectedEventArgs>? DirectTriggerDetected;

    public KeyboardHookService(IRapidExpressionParser parser, int idleResetSeconds = 8)
    {
        _parser = parser ?? throw new ArgumentNullException(nameof(parser));
        _idleResetTimeout = TimeSpan.FromSeconds(Math.Max(1, idleResetSeconds));
        _hookProcDelegate = HookCallback;
        AllowInjectedEvents = ReadAllowInjectedFromEnvironment();
    }

    public void Start()
    {
        lock (_lifecycleSync)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            if (_hookThread is not null && _hookThread.IsAlive)
            {
                return;
            }

            _dispatchChannel = Channel.CreateUnbounded<DirectTriggerDetectedEventArgs>(
                new UnboundedChannelOptions { SingleReader = true, SingleWriter = false });
            _dispatchWorker = Task.Run(() => RunDispatchLoopAsync(_dispatchChannel.Reader));

            var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _hookThread = new Thread(() => RunHookLoop(ready))
            {
                IsBackground = true,
                Name = "PressInsert-KeyboardHook",
            };
            _hookThread.Start();
            _ = ready.Task.Wait(TimeSpan.FromSeconds(3));
        }
    }

    public void Stop()
    {
        Thread? thread;
        uint tid;
        Channel<DirectTriggerDetectedEventArgs>? channel;
        Task? worker;

        lock (_lifecycleSync)
        {
            thread = _hookThread;
            tid = _hookThreadId;
            channel = _dispatchChannel;
            worker = _dispatchWorker;
            _hookThread = null;
            _dispatchChannel = null;
            _dispatchWorker = null;
        }

        if (tid != 0)
        {
            _ = NativeMethods.PostThreadMessageW(tid, NativeMethods.WM_QUIT, 0, 0);
        }

        if (thread is not null && thread.IsAlive && thread != Thread.CurrentThread)
        {
            thread.Join(TimeSpan.FromSeconds(2));
        }

        channel?.Writer.TryComplete();
        if (worker is not null)
        {
            try
            {
                worker.Wait(TimeSpan.FromSeconds(1));
            }
            catch
            {
                // Ignore cancellation / handler faults during shutdown.
            }
        }

        ClearBuffer();
    }

    public void ClearBuffer()
    {
        lock (_bufferSync)
        {
            _buffer = string.Empty;
        }
    }

    public IDisposable SuspendCapture()
    {
        Interlocked.Increment(ref _suspendRefCount);
        return new SuspendGuard(this);
    }

    internal string GetBufferSnapshotForTesting()
    {
        lock (_bufferSync)
        {
            return _buffer;
        }
    }

    /// <summary>
    /// Pure, deterministic keystroke processor invoked from the low-level hook callback
    /// and directly testable without injecting OS-wide keyboard events.
    /// Returns <c>true</c> when the hook must swallow the keystroke (valid trigger on Enter).
    /// </summary>
    internal bool ProcessKeyEvent(
        uint vkCode,
        char? translatedChar,
        bool isInjected,
        bool isShortcutModifierPressed,
        nint foregroundHwnd,
        bool isOwnProcessForeground,
        DateTimeOffset now,
        out DirectTriggerDetectedEventArgs? detectedEvent)
    {
        detectedEvent = null;

        if (Volatile.Read(ref _suspendRefCount) > 0)
        {
            return false;
        }

        if (isInjected && !AllowInjectedEvents)
        {
            return false;
        }

        lock (_bufferSync)
        {
            if (isOwnProcessForeground)
            {
                _buffer = string.Empty;
                _lastInputAt = now;
                return false;
            }

            if (_lastForegroundHwnd != foregroundHwnd)
            {
                _lastForegroundHwnd = foregroundHwnd;
                _buffer = string.Empty;
            }

            if (_lastInputAt.HasValue && (now - _lastInputAt.Value) > _idleResetTimeout)
            {
                _buffer = string.Empty;
            }

            if (vkCode == NativeMethods.VK_RETURN)
            {
                bool swallow = false;
                if (_buffer.Length > 0)
                {
                    ParsedTriggerExpression? parsed = _parser.ExtractDirectTrigger(_buffer);
                    if (parsed is not null)
                    {
                        detectedEvent = new DirectTriggerDetectedEventArgs(parsed, foregroundHwnd);
                        swallow = true;
                    }
                }

                _buffer = string.Empty;
                _lastInputAt = now;
                return swallow;
            }

            if (isShortcutModifierPressed)
            {
                _lastInputAt = now;
                return false;
            }

            if (vkCode == NativeMethods.VK_BACK)
            {
                if (_buffer.Length > 0)
                {
                    _buffer = PopLastScalar(_buffer);
                }
                _lastInputAt = now;
                return false;
            }

            if (translatedChar.HasValue)
            {
                _buffer = _parser.AppendBufferCharWithLimit(
                    _buffer,
                    translatedChar.Value,
                    PressInsertConstants.MaxTriggerBufferBytes);
            }

            _lastInputAt = now;
            return false;
        }
    }

    private void RunHookLoop(TaskCompletionSource<bool> ready)
    {
        _hookThreadId = NativeMethods.GetCurrentThreadId();
        nint hModule = NativeMethods.GetModuleHandleW(null);
        nint hook = NativeMethods.SetWindowsHookExW(
            NativeMethods.WH_KEYBOARD_LL,
            _hookProcDelegate,
            hModule,
            0);

        _isInstalled = hook != 0;
        ready.TrySetResult(_isInstalled);

        if (hook == 0)
        {
            _hookThreadId = 0;
            return;
        }

        try
        {
            while (true)
            {
                int ret = NativeMethods.GetMessageW(out NativeMethods.MSG msg, 0, 0, 0);
                if (ret <= 0)
                {
                    break;
                }
                NativeMethods.TranslateMessage(ref msg);
                NativeMethods.DispatchMessageW(ref msg);
            }
        }
        finally
        {
            _ = NativeMethods.UnhookWindowsHookEx(hook);
            _isInstalled = false;
            _hookThreadId = 0;
            ResetModifierState();
        }
    }

    private void ResetModifierState()
    {
        _lShiftDown = false;
        _rShiftDown = false;
        _lCtrlDown = false;
        _rCtrlDown = false;
        _lAltDown = false;
        _rAltDown = false;
        _lWinDown = false;
        _rWinDown = false;
        _modifierStreamSeen = false;
        _lastModifierEventTickMs = 0;
    }

    private nint HookCallback(int nCode, nuint wParam, nint lParam)
    {
        if (nCode < 0)
        {
            return NativeMethods.CallNextHookEx(0, nCode, wParam, lParam);
        }

        uint message = (uint)wParam;
        bool isKeyDown = message == NativeMethods.WM_KEYDOWN || message == NativeMethods.WM_SYSKEYDOWN;
        bool isKeyUp = message == NativeMethods.WM_KEYUP || message == NativeMethods.WM_SYSKEYUP;
        if (!isKeyDown && !isKeyUp)
        {
            return NativeMethods.CallNextHookEx(0, nCode, wParam, lParam);
        }

        NativeMethods.KBDLLHOOKSTRUCT kb = Marshal.PtrToStructure<NativeMethods.KBDLLHOOKSTRUCT>(lParam);

        // Update FIFO modifier tracking on both KEYDOWN and KEYUP before filtering/translating.
        if (UpdateModifierState(kb.vkCode, isKeyDown))
        {
            return NativeMethods.CallNextHookEx(0, nCode, wParam, lParam);
        }

        if (!isKeyDown)
        {
            return NativeMethods.CallNextHookEx(0, nCode, wParam, lParam);
        }

        bool isInjected = (kb.flags & (NativeMethods.LLKHF_INJECTED | NativeMethods.LLKHF_LOWER_IL_INJECTED)) != 0;

        nint foregroundHwnd = NativeMethods.GetForegroundWindow();
        bool isOwnForeground = IsOwnForeground(foregroundHwnd);
        bool isShortcutMod = IsShortcutModifierActive();

        char? translated = null;
        if (kb.vkCode != NativeMethods.VK_RETURN && kb.vkCode != NativeMethods.VK_BACK && !isShortcutMod && !isOwnForeground)
        {
            translated = MapVirtualKeyToChar(kb.vkCode, kb.scanCode, IsShiftActive(), foregroundHwnd);
        }

        bool swallow = ProcessKeyEvent(
            kb.vkCode,
            translated,
            isInjected,
            isShortcutMod,
            foregroundHwnd,
            isOwnForeground,
            DateTimeOffset.UtcNow,
            out DirectTriggerDetectedEventArgs? detected);

        if (swallow && detected is not null)
        {
            Channel<DirectTriggerDetectedEventArgs>? channel = _dispatchChannel;
            if (channel is not null && channel.Writer.TryWrite(detected))
            {
                return 1;
            }
        }

        return NativeMethods.CallNextHookEx(0, nCode, wParam, lParam);
    }

    private async Task RunDispatchLoopAsync(ChannelReader<DirectTriggerDetectedEventArgs> reader)
    {
        await foreach (DirectTriggerDetectedEventArgs args in reader.ReadAllAsync().ConfigureAwait(false))
        {
            try
            {
                DirectTriggerDetected?.Invoke(this, args);
            }
            catch
            {
                // Isolate subscriber exceptions from breaking the trigger worker loop.
            }
        }
    }

    private bool IsOwnForeground(nint foregroundHwnd)
    {
        if (foregroundHwnd == 0)
        {
            return false;
        }
        _ = NativeMethods.GetWindowThreadProcessId(foregroundHwnd, out uint pid);
        return pid != 0 && pid == _ownProcessId;
    }

    internal static char? MapVirtualKeyToChar(uint vkCode, uint scanCode, bool shiftPressed, nint foregroundHwnd)
    {
        // Support KEYEVENTF_UNICODE (VK_PACKET = 0xE7) where scanCode carries the UTF-16 code unit.
        if (vkCode == 0xE7)
        {
            char packetChar = (char)scanCode;
            return scanCode > 0 && !char.IsControl(packetChar) ? packetChar : null;
        }

        if (vkCode >= NativeMethods.VK_NUMPAD0 && vkCode <= NativeMethods.VK_NUMPAD9)
        {
            return (char)('0' + (vkCode - NativeMethods.VK_NUMPAD0));
        }

        return vkCode switch
        {
            NativeMethods.VK_SUBTRACT => '-',
            NativeMethods.VK_ADD => '+',
            NativeMethods.VK_MULTIPLY => '*',
            NativeMethods.VK_SPACE => ' ',
            _ => MapLayoutAwareChar(vkCode, scanCode, shiftPressed, foregroundHwnd),
        };
    }

    private static char? MapLayoutAwareChar(uint vkCode, uint scanCode, bool shiftPressed, nint foregroundHwnd)
    {
        byte[] keyState = new byte[256];
        if (shiftPressed)
        {
            keyState[NativeMethods.VK_SHIFT] = 0x80;
            keyState[NativeMethods.VK_LSHIFT] = 0x80;
        }
        if ((NativeMethods.GetKeyState(NativeMethods.VK_CAPITAL) & 0x0001) != 0)
        {
            keyState[NativeMethods.VK_CAPITAL] = 0x01;
        }

        uint threadId = foregroundHwnd != 0 ? NativeMethods.GetWindowThreadProcessId(foregroundHwnd, out _) : 0;
        nint hkl = NativeMethods.GetKeyboardLayout(threadId);
        uint effectiveScanCode = scanCode != 0 ? scanCode : NativeMethods.MapVirtualKeyW(vkCode, 0);
        char[] chars = new char[8];

        // Flag 0x4 (Win10 1607+) avoids mutating keyboard dead-key state during hook inspection.
        int written = NativeMethods.ToUnicodeEx(vkCode, effectiveScanCode, keyState, chars, chars.Length, 0x04, hkl);
        if (written > 0 && !char.IsControl(chars[0]))
        {
            return chars[0];
        }

        return null;
    }

    internal bool UpdateModifierState(uint vkCode, bool isKeyDown)
    {
        bool matched = true;
        switch (vkCode)
        {
            case NativeMethods.VK_LSHIFT:
                _lShiftDown = isKeyDown;
                break;
            case NativeMethods.VK_RSHIFT:
                _rShiftDown = isKeyDown;
                break;
            case NativeMethods.VK_SHIFT:
                // Generic VK_SHIFT down only sets left-shift so a subsequent VK_LSHIFT key-up
                // never leaves _rShiftDown stuck for 5 seconds; generic key-up clears both sides.
                _lShiftDown = isKeyDown;
                if (!isKeyDown)
                {
                    _rShiftDown = false;
                }
                break;
            case NativeMethods.VK_LCONTROL:
                _lCtrlDown = isKeyDown;
                break;
            case NativeMethods.VK_RCONTROL:
                _rCtrlDown = isKeyDown;
                break;
            case NativeMethods.VK_CONTROL:
                _lCtrlDown = isKeyDown;
                if (!isKeyDown)
                {
                    _rCtrlDown = false;
                }
                break;
            case NativeMethods.VK_LMENU:
                _lAltDown = isKeyDown;
                break;
            case NativeMethods.VK_RMENU:
                _rAltDown = isKeyDown;
                break;
            case NativeMethods.VK_MENU:
                _lAltDown = isKeyDown;
                if (!isKeyDown)
                {
                    _rAltDown = false;
                }
                break;
            case NativeMethods.VK_LWIN:
                _lWinDown = isKeyDown;
                break;
            case NativeMethods.VK_RWIN:
                _rWinDown = isKeyDown;
                break;
            default:
                matched = false;
                break;
        }

        if (matched)
        {
            _modifierStreamSeen = true;
            _lastModifierEventTickMs = Environment.TickCount64;
        }

        return matched;
    }

    internal bool IsShiftActive()
    {
        ReconcileStaleModifiersIfIdle();
        return _lShiftDown || _rShiftDown || (!_modifierStreamSeen && IsKeyPressed(NativeMethods.VK_SHIFT));
    }

    internal bool IsShortcutModifierActive()
    {
        ReconcileStaleModifiersIfIdle();
        return _lCtrlDown || _rCtrlDown || _lAltDown || _rAltDown || _lWinDown || _rWinDown
            || (!_modifierStreamSeen && IsShortcutModifierPressed());
    }

    private void ReconcileStaleModifiersIfIdle()
    {
        // Self-heal if a modifier KEYUP was lost during UAC/lock-screen/desktop switch.
        // Never fires during active keystroke/SendInput bursts (< 5s).
        if (!_modifierStreamSeen || (Environment.TickCount64 - _lastModifierEventTickMs) <= 5000)
        {
            return;
        }

        if (_lShiftDown && !IsKeyPressed(NativeMethods.VK_LSHIFT)) _lShiftDown = false;
        if (_rShiftDown && !IsKeyPressed(NativeMethods.VK_RSHIFT)) _rShiftDown = false;
        if (_lCtrlDown && !IsKeyPressed(NativeMethods.VK_LCONTROL)) _lCtrlDown = false;
        if (_rCtrlDown && !IsKeyPressed(NativeMethods.VK_RCONTROL)) _rCtrlDown = false;
        if (_lAltDown && !IsKeyPressed(NativeMethods.VK_LMENU)) _lAltDown = false;
        if (_rAltDown && !IsKeyPressed(NativeMethods.VK_RMENU)) _rAltDown = false;
        if (_lWinDown && !IsKeyPressed(NativeMethods.VK_LWIN)) _lWinDown = false;
        if (_rWinDown && !IsKeyPressed(NativeMethods.VK_RWIN)) _rWinDown = false;
    }

    private static bool IsKeyPressed(ushort vk) => (NativeMethods.GetAsyncKeyState(vk) & 0x8000) != 0;

    private static bool IsShortcutModifierPressed() =>
        IsKeyPressed(NativeMethods.VK_CONTROL)
        || IsKeyPressed(NativeMethods.VK_MENU)
        || IsKeyPressed(NativeMethods.VK_LWIN)
        || IsKeyPressed(NativeMethods.VK_RWIN);

    private static string PopLastScalar(string text)
    {
        if (text.Length >= 2 && char.IsLowSurrogate(text[^1]) && char.IsHighSurrogate(text[^2]))
        {
            return text[..^2];
        }
        return text[..^1];
    }

    private static bool ReadAllowInjectedFromEnvironment()
    {
        string? value = Environment.GetEnvironmentVariable("PI_ALLOW_INJECTED_DIRECT_INSERT")?.Trim();
        return string.Equals(value, "1", StringComparison.Ordinal)
            || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase);
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }
        _disposed = true;
        Stop();
    }

    private sealed class SuspendGuard(KeyboardHookService owner) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                if (Interlocked.Decrement(ref owner._suspendRefCount) < 0)
                {
                    Interlocked.Exchange(ref owner._suspendRefCount, 0);
                }
            }
        }
    }
}
