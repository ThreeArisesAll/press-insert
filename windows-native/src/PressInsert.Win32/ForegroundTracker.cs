using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;

namespace PressInsert.Win32;

/// <summary>
/// Tracks external foreground windows via <c>SetWinEventHook(EVENT_SYSTEM_FOREGROUND)</c>,
/// resolves caret/focus screen rects and monitor work areas, detects terminal processes,
/// supports isolated desktop E2E target-state overrides, and restores Win32 window focus.
/// </summary>
public sealed class ForegroundTracker : IForegroundTracker
{
    private readonly object _sync = new();
    private readonly uint _ownProcessId = (uint)Environment.ProcessId;
    private readonly NativeMethods.WinEventProc _winEventDelegate;

    private Thread? _hookThread;
    private uint _hookThreadId;
    private TargetWindowSnapshot? _currentTarget;
    private bool _disposed;

    public TargetWindowSnapshot? CurrentTarget
    {
        get
        {
            TargetWindowSnapshot? e2eOverride = TryReadE2ETargetOverride();
            if (e2eOverride is not null)
            {
                lock (_sync)
                {
                    _currentTarget = e2eOverride;
                }
                return e2eOverride;
            }

            lock (_sync)
            {
                return _currentTarget;
            }
        }
    }

    public event EventHandler<TargetWindowSnapshot>? ExternalTargetChanged;

    public ForegroundTracker()
    {
        _winEventDelegate = OnWinEvent;
    }

    public void Start()
    {
        lock (_sync)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            if (_hookThread is not null && _hookThread.IsAlive)
            {
                return;
            }

            // Seed initial external foreground target if available.
            TargetWindowSnapshot current = CaptureForegroundWindow();
            if (IsValidExternalTarget(current))
            {
                _currentTarget = current;
            }

            var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _hookThread = new Thread(() => RunEventHookLoop(ready))
            {
                IsBackground = true,
                Name = "PressInsert-ForegroundTracker",
            };
            _hookThread.Start();
            _ = ready.Task.Wait(TimeSpan.FromSeconds(3));
        }
    }

    public void Stop()
    {
        Thread? thread;
        uint tid;
        lock (_sync)
        {
            thread = _hookThread;
            tid = _hookThreadId;
            _hookThread = null;
        }

        if (tid != 0)
        {
            _ = NativeMethods.PostThreadMessageW(tid, NativeMethods.WM_QUIT, 0, 0);
        }

        if (thread is not null && thread.IsAlive && thread != Thread.CurrentThread)
        {
            thread.Join(TimeSpan.FromSeconds(2));
        }
    }

    public TargetWindowSnapshot CaptureForegroundWindow()
    {
        nint hwnd = NativeMethods.GetForegroundWindow();
        return CaptureWindowInfo(hwnd);
    }

    public unsafe TargetWindowSnapshot CaptureWindowInfo(nint hwnd)
    {
        if (hwnd == 0 || !NativeMethods.IsWindow(hwnd))
        {
            return new TargetWindowSnapshot(
                WindowHandle: 0,
                FocusHandle: 0,
                ProcessId: 0,
                ProcessName: null,
                WindowTitle: null,
                IsTerminal: false,
                TargetKind: FocusTargetKind.None);
        }

        uint threadId = NativeMethods.GetWindowThreadProcessId(hwnd, out uint pid);
        string? processName = TryGetProcessExecutableName(pid);
        string? windowTitle = TryGetWindowTitle(hwnd);

        nint focusHandle = 0;
        ScreenRect? caretRect = null;
        if (threadId != 0)
        {
            var gui = new NativeMethods.GUITHREADINFO
            {
                cbSize = (uint)Marshal.SizeOf<NativeMethods.GUITHREADINFO>(),
            };
            if (NativeMethods.GetGUIThreadInfo(threadId, ref gui))
            {
                focusHandle = gui.hwndFocus;
                caretRect = TryExtractCaretScreenRect(gui);
            }
        }

        ScreenRect? workArea = TryGetMonitorWorkArea(hwnd);
        bool isTerminal = IsTerminalProcess(processName);
        FocusTargetKind kind = focusHandle != 0
            ? FocusTargetKind.FocusHandle
            : FocusTargetKind.WindowHandle;

        return new TargetWindowSnapshot(
            WindowHandle: hwnd,
            FocusHandle: focusHandle,
            ProcessId: pid,
            ProcessName: processName,
            WindowTitle: windowTitle,
            IsTerminal: isTerminal,
            TargetKind: kind,
            CaretOrFocusRect: caretRect,
            MonitorWorkArea: workArea);
    }

    public bool HasTargetFocus(TargetWindowSnapshot target)
    {
        if (!IsValidExternalTarget(target))
        {
            return false;
        }

        nint foreground = NativeMethods.GetForegroundWindow();
        if (foreground != target.WindowHandle)
        {
            return false;
        }

        // Verify HWND still belongs to the snapshotted PID to prevent pasting into a recycled HWND.
        return IsWindowOwnedByExpectedPid(target.WindowHandle, target.ProcessId);
    }

    public bool RestoreFocus(TargetWindowSnapshot target)
    {
        if (!IsValidExternalTarget(target) ||
            !NativeMethods.IsWindow(target.WindowHandle) ||
            !IsWindowOwnedByExpectedPid(target.WindowHandle, target.ProcessId))
        {
            return false;
        }

        nint targetHwnd = target.WindowHandle;
        if (NativeMethods.GetForegroundWindow() == targetHwnd)
        {
            return true;
        }

        // Ensure calling ThreadPool threads have a Win32 message queue; otherwise AttachThreadInput silently fails.
        _ = NativeMethods.PeekMessageW(out _, 0, 0, 0, 0);

        if (target.ProcessId != 0)
        {
            _ = NativeMethods.AllowSetForegroundWindow(target.ProcessId);
        }

        nint currentFg = NativeMethods.GetForegroundWindow();
        uint callerThread = NativeMethods.GetCurrentThreadId();
        uint foregroundThread = currentFg != 0 ? NativeMethods.GetWindowThreadProcessId(currentFg, out _) : 0;
        uint targetThread = NativeMethods.GetWindowThreadProcessId(targetHwnd, out _);

        bool attachedFg = false;
        bool attachedTarget = false;

        try
        {
            if (foregroundThread != 0 && foregroundThread != callerThread)
            {
                attachedFg = NativeMethods.AttachThreadInput(callerThread, foregroundThread, true);
            }

            if (targetThread != 0 && targetThread != callerThread && targetThread != foregroundThread)
            {
                attachedTarget = NativeMethods.AttachThreadInput(callerThread, targetThread, true);
            }

            if (NativeMethods.IsIconic(targetHwnd))
            {
                _ = NativeMethods.ShowWindow(targetHwnd, NativeMethods.SW_RESTORE);
            }
            else
            {
                _ = NativeMethods.ShowWindow(targetHwnd, NativeMethods.SW_SHOW);
            }

            _ = NativeMethods.BringWindowToTop(targetHwnd);
            _ = NativeMethods.SetForegroundWindow(targetHwnd);

            if (NativeMethods.GetForegroundWindow() != targetHwnd)
            {
                NativeMethods.SwitchToThisWindow(targetHwnd, fAltTab: true);
                _ = NativeMethods.BringWindowToTop(targetHwnd);
                _ = NativeMethods.SetForegroundWindow(targetHwnd);
            }

            bool canSetChildFocus = targetThread == callerThread
                || attachedTarget
                || (attachedFg && targetThread == foregroundThread);

            if (canSetChildFocus && target.FocusHandle != 0 && NativeMethods.IsWindow(target.FocusHandle))
            {
                _ = NativeMethods.SetFocus(target.FocusHandle);
            }
        }
        finally
        {
            if (attachedTarget)
            {
                _ = NativeMethods.AttachThreadInput(callerThread, targetThread, false);
            }
            if (attachedFg)
            {
                _ = NativeMethods.AttachThreadInput(callerThread, foregroundThread, false);
            }
        }

        return NativeMethods.GetForegroundWindow() == targetHwnd
            && IsWindowOwnedByExpectedPid(targetHwnd, target.ProcessId);
    }

    internal static bool IsWindowOwnedByExpectedPid(nint hwnd, uint expectedPid)
    {
        if (expectedPid == 0)
        {
            return true;
        }

        _ = NativeMethods.GetWindowThreadProcessId(hwnd, out uint actualPid);
        return actualPid != 0 && actualPid == expectedPid;
    }

    public bool IsOwnProcessWindow(nint hwnd)
    {
        if (hwnd == 0)
        {
            return false;
        }

        _ = NativeMethods.GetWindowThreadProcessId(hwnd, out uint pid);
        return pid != 0 && pid == _ownProcessId;
    }

    public bool IsTerminalProcess(string? processName)
    {
        if (string.IsNullOrWhiteSpace(processName))
        {
            return false;
        }

        string fileName = Path.GetFileName(processName.Trim());
        foreach (string terminalExe in PressInsertConstants.WindowsTerminalExeNames)
        {
            if (string.Equals(fileName, terminalExe, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            // Also tolerate process names without ".exe" suffix (e.g. Process.ProcessName).
            string withoutExt = Path.GetFileNameWithoutExtension(terminalExe);
            if (string.Equals(fileName, withoutExt, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    public ScreenRect? TryGetCaretOrFocusRect(TargetWindowSnapshot target)
    {
        if (target.WindowHandle != 0 && NativeMethods.IsWindow(target.WindowHandle))
        {
            uint tid = NativeMethods.GetWindowThreadProcessId(target.WindowHandle, out _);
            if (tid != 0)
            {
                var gui = new NativeMethods.GUITHREADINFO
                {
                    cbSize = (uint)Marshal.SizeOf<NativeMethods.GUITHREADINFO>(),
                };
                if (NativeMethods.GetGUIThreadInfo(tid, ref gui))
                {
                    ScreenRect? caret = TryExtractCaretScreenRect(gui);
                    if (caret is not null)
                    {
                        return caret;
                    }

                    if (gui.hwndFocus != 0 && TryGetWindowScreenRect(gui.hwndFocus) is { } focusRect)
                    {
                        return focusRect;
                    }
                }
            }

            if (target.FocusHandle != 0 && TryGetWindowScreenRect(target.FocusHandle) is { } savedFocusRect)
            {
                return savedFocusRect;
            }

            if (TryGetWindowScreenRect(target.WindowHandle) is { } windowRect)
            {
                return windowRect;
            }
        }

        if (NativeMethods.GetCursorPos(out NativeMethods.POINT pt))
        {
            return new ScreenRect(pt.X, pt.Y, 1, 1);
        }

        return target.CaretOrFocusRect;
    }

    public ScreenRect? TryGetMonitorWorkArea(nint hwnd)
    {
        if (hwnd == 0 || !NativeMethods.IsWindow(hwnd))
        {
            return null;
        }

        nint monitor = NativeMethods.MonitorFromWindow(hwnd, NativeMethods.MONITOR_DEFAULTTONEAREST);
        if (monitor == 0)
        {
            return null;
        }

        var info = new NativeMethods.MONITORINFO
        {
            cbSize = (uint)Marshal.SizeOf<NativeMethods.MONITORINFO>(),
        };

        if (!NativeMethods.GetMonitorInfoW(monitor, ref info))
        {
            return null;
        }

        int width = info.rcWork.Width;
        int height = info.rcWork.Height;
        return width > 0 && height > 0
            ? new ScreenRect(info.rcWork.Left, info.rcWork.Top, width, height)
            : null;
    }

    /// <summary>
    /// Reads the isolated desktop E2E target override file when <c>PRESSINSERT_DESKTOP_E2E=1</c>
    /// and <c>PRESSINSERT_E2E_TARGET_STATE_FILE</c> is set. Supports JSON (<c>{"hwnd":...,"pid":...}</c>),
    /// plain integer/hex HWND (upstream Windows E2E format), and <c>pid|hwnd</c>.
    /// </summary>
    public TargetWindowSnapshot? TryReadE2ETargetOverride()
    {
        if (!SingleInstanceGuard.IsDesktopE2EMode())
        {
            return null;
        }

        string? filePath = Environment.GetEnvironmentVariable("PRESSINSERT_E2E_TARGET_STATE_FILE");
        if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
        {
            return null;
        }

        try
        {
            string raw = File.ReadAllText(filePath).Trim();
            if (!TryParseE2ETargetState(raw, out nint hwnd, out uint pidOverride))
            {
                return null;
            }

            if (hwnd == 0 || IsOwnProcessWindow(hwnd))
            {
                return null;
            }

            TargetWindowSnapshot snapshot = CaptureWindowInfo(hwnd);
            if (snapshot.WindowHandle == 0 && pidOverride != 0)
            {
                return new TargetWindowSnapshot(
                    WindowHandle: hwnd,
                    FocusHandle: 0,
                    ProcessId: pidOverride,
                    ProcessName: TryGetProcessExecutableName(pidOverride),
                    WindowTitle: null,
                    IsTerminal: false,
                    TargetKind: FocusTargetKind.WindowHandle);
            }

            return snapshot.HasRestorableHandle ? snapshot : null;
        }
        catch
        {
            return null;
        }
    }

    internal static bool TryParseE2ETargetState(string raw, out nint hwnd, out uint pid)
    {
        hwnd = 0;
        pid = 0;
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        string trimmed = raw.Trim();
        if (trimmed.StartsWith('{'))
        {
            try
            {
                using JsonDocument doc = JsonDocument.Parse(trimmed);
                JsonElement root = doc.RootElement;
                if (root.ValueKind != JsonValueKind.Object)
                {
                    return false;
                }

                if (root.TryGetProperty("pid", out JsonElement pidEl))
                {
                    if (pidEl.ValueKind == JsonValueKind.Number && pidEl.TryGetUInt32(out uint parsedPid))
                    {
                        pid = parsedPid;
                    }
                    else if (pidEl.ValueKind == JsonValueKind.String && uint.TryParse(pidEl.GetString(), out uint strPid))
                    {
                        pid = strPid;
                    }
                }

                if (root.TryGetProperty("hwnd", out JsonElement hwndEl) ||
                    root.TryGetProperty("windowHandle", out hwndEl) ||
                    root.TryGetProperty("window_handle", out hwndEl))
                {
                    if (hwndEl.ValueKind == JsonValueKind.Number && hwndEl.TryGetInt64(out long hNum) && hNum != 0)
                    {
                        hwnd = (nint)hNum;
                        return true;
                    }

                    if (hwndEl.ValueKind == JsonValueKind.String && TryParseHandleString(hwndEl.GetString(), out nint hStr))
                    {
                        hwnd = hStr;
                        return true;
                    }
                }

                return false;
            }
            catch (JsonException)
            {
                return false;
            }
        }

        int pipeIndex = trimmed.IndexOf('|');
        if (pipeIndex > 0)
        {
            string left = trimmed[..pipeIndex].Trim();
            string right = trimmed[(pipeIndex + 1)..].Trim();
            _ = uint.TryParse(left, out pid);
            return TryParseHandleString(right, out hwnd);
        }

        return TryParseHandleString(trimmed, out hwnd);
    }

    private static bool TryParseHandleString(string? text, out nint hwnd)
    {
        hwnd = 0;
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        string s = text.Trim();
        if (s.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
        {
            if (ulong.TryParse(s[2..], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out ulong hexVal) && hexVal != 0)
            {
                hwnd = unchecked((nint)hexVal);
                return true;
            }
            return false;
        }

        if (long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out long decVal) && decVal != 0)
        {
            hwnd = (nint)decVal;
            return true;
        }

        return false;
    }

    private void RunEventHookLoop(TaskCompletionSource<bool> ready)
    {
        _hookThreadId = NativeMethods.GetCurrentThreadId();
        nint hook = NativeMethods.SetWinEventHook(
            NativeMethods.EVENT_SYSTEM_FOREGROUND,
            NativeMethods.EVENT_SYSTEM_FOREGROUND,
            0,
            _winEventDelegate,
            0,
            0,
            NativeMethods.WINEVENT_OUTOFCONTEXT | NativeMethods.WINEVENT_SKIPOWNPROCESS);

        ready.TrySetResult(hook != 0);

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
            _ = NativeMethods.UnhookWinEvent(hook);
            _hookThreadId = 0;
        }
    }

    private void OnWinEvent(
        nint hWinEventHook,
        uint eventType,
        nint hwnd,
        int idObject,
        int idChild,
        uint idEventThread,
        uint dwmsEventTime)
    {
        if (eventType != NativeMethods.EVENT_SYSTEM_FOREGROUND || hwnd == 0 || IsOwnProcessWindow(hwnd))
        {
            return;
        }

        TargetWindowSnapshot snapshot = CaptureWindowInfo(hwnd);
        if (!IsValidExternalTarget(snapshot))
        {
            return;
        }

        lock (_sync)
        {
            _currentTarget = snapshot;
        }

        ThreadPool.QueueUserWorkItem(_ => ExternalTargetChanged?.Invoke(this, snapshot));
    }

    private bool IsValidExternalTarget(TargetWindowSnapshot? snapshot) =>
        snapshot is not null
        && snapshot.HasRestorableHandle
        && snapshot.ProcessId != _ownProcessId
        && !IsOwnProcessWindow(snapshot.WindowHandle);

    private static ScreenRect? TryExtractCaretScreenRect(NativeMethods.GUITHREADINFO gui)
    {
        if (gui.hwndCaret == 0)
        {
            return null;
        }

        int width = gui.rcCaret.Width;
        int height = gui.rcCaret.Height;
        if (width < 0 || height < 0 || (width == 0 && height == 0))
        {
            return null;
        }

        var topLeft = new NativeMethods.POINT { X = gui.rcCaret.Left, Y = gui.rcCaret.Top };
        if (!NativeMethods.ClientToScreen(gui.hwndCaret, ref topLeft))
        {
            return null;
        }

        return new ScreenRect(topLeft.X, topLeft.Y, Math.Max(width, 1), Math.Max(height, 1));
    }

    private static ScreenRect? TryGetWindowScreenRect(nint hwnd)
    {
        if (hwnd == 0 || !NativeMethods.GetWindowRect(hwnd, out NativeMethods.RECT rect))
        {
            return null;
        }

        int width = rect.Width;
        int height = rect.Height;
        return width > 0 && height > 0
            ? new ScreenRect(rect.Left, rect.Top, width, height)
            : null;
    }

    private static unsafe string? TryGetWindowTitle(nint hwnd)
    {
        char* buffer = stackalloc char[512];
        int len = NativeMethods.GetWindowTextW(hwnd, buffer, 512);
        return len > 0 ? new string(buffer, 0, len) : null;
    }

    private static unsafe string? TryGetProcessExecutableName(uint pid)
    {
        if (pid == 0)
        {
            return null;
        }

        nint hProcess = NativeMethods.OpenProcess(NativeMethods.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (hProcess == 0)
        {
            return null;
        }

        try
        {
            char* buffer = stackalloc char[1024];
            uint size = 1024;
            if (!NativeMethods.QueryFullProcessImageNameW(hProcess, 0, buffer, ref size) || size == 0)
            {
                return null;
            }

            string fullPath = new(buffer, 0, (int)size);
            return Path.GetFileName(fullPath);
        }
        finally
        {
            _ = NativeMethods.CloseHandle(hProcess);
        }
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
}
