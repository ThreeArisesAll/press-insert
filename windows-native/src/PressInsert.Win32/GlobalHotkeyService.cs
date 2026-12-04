using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;

namespace PressInsert.Win32;

/// <summary>
/// Registers global Windows hotkeys (<c>Insert</c> and <c>Ctrl+Alt+I</c>) on a dedicated hidden
/// <c>HWND_MESSAGE</c> window thread and tolerates hotkey conflicts gracefully.
/// Uses a managed command queue + <see cref="TaskCompletionSource{TResult}"/> (zero <c>GCHandle</c>
/// allocations and zero event-disposal races).
/// </summary>
public sealed class GlobalHotkeyService : IGlobalHotkeyService
{
    private const int HotkeyIdInsert = 1;
    private const int HotkeyIdCtrlAltI = 2;
    private const uint WmProcessPendingOps = NativeMethods.WM_APP + 201;

    private enum PendingOpKind
    {
        RegisterDefaults,
        UnregisterAll,
    }

    private readonly record struct PendingOp(PendingOpKind Kind, TaskCompletionSource<bool> Completion);

    private readonly object _sync = new();
    private readonly ConcurrentQueue<PendingOp> _pendingOps = new();
    private readonly NativeMethods.WndProc _wndProcDelegate;
    private readonly string _className;

    private Thread? _pumpThread;
    private uint _pumpThreadId;
    private nint _messageHwnd;
    private bool _disposed;

    public bool IsInsertKeyRegistered { get; private set; }
    public bool IsCtrlAltIRegistered { get; private set; }
    public string? LastWarning { get; private set; }

    public event EventHandler? InsertHotkeyPressed;

    public GlobalHotkeyService()
    {
        _wndProcDelegate = WindowProc;
        _className = $"PressInsertHotkeySink_{Guid.NewGuid():N}";
    }

    public bool RegisterDefaults()
    {
        Task<bool>? startupTask;
        lock (_sync)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            startupTask = EnsureMessageLoopStartedLocked();
        }

        if (startupTask is not null)
        {
            _ = startupTask.Wait(TimeSpan.FromSeconds(3));
        }

        if (!EnqueueAndWait(PendingOpKind.RegisterDefaults))
        {
            return false;
        }

        return IsInsertKeyRegistered || IsCtrlAltIRegistered;
    }

    public void UnregisterAll()
    {
        _ = EnqueueAndWait(PendingOpKind.UnregisterAll);
    }

    private bool EnqueueAndWait(PendingOpKind kind)
    {
        nint hwnd = Volatile.Read(ref _messageHwnd);
        if (hwnd == 0)
        {
            return false;
        }

        var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pendingOps.Enqueue(new PendingOp(kind, tcs));

        if (!NativeMethods.PostMessageW(hwnd, WmProcessPendingOps, 0, 0))
        {
            DrainPendingOpsAsFailed();
            return false;
        }

        return tcs.Task.Wait(TimeSpan.FromSeconds(2)) && tcs.Task.Result;
    }

    private Task<bool>? EnsureMessageLoopStartedLocked()
    {
        if (_pumpThread is not null && _pumpThread.IsAlive)
        {
            return null;
        }

        var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pumpThread = new Thread(() => RunMessageLoop(ready))
        {
            IsBackground = true,
            Name = "PressInsert-GlobalHotkeys",
        };
        _pumpThread.Start();
        return ready.Task;
    }

    private void RunMessageLoop(TaskCompletionSource<bool> ready)
    {
        Volatile.Write(ref _pumpThreadId, NativeMethods.GetCurrentThreadId());
        nint hInstance = NativeMethods.GetModuleHandleW(null);

        var wc = new NativeMethods.WNDCLASSEXW
        {
            cbSize = (uint)Marshal.SizeOf<NativeMethods.WNDCLASSEXW>(),
            lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcDelegate),
            hInstance = hInstance,
            lpszClassName = _className,
        };

        ushort atom = NativeMethods.RegisterClassExW(ref wc);
        if (atom == 0)
        {
            LastWarning = $"RegisterClassExW failed ({Marshal.GetLastWin32Error()})";
            Volatile.Write(ref _pumpThreadId, 0);
            ready.TrySetResult(false);
            return;
        }

        nint hwnd = NativeMethods.CreateWindowExW(
            0,
            _className,
            "PressInsertHotkeySink",
            0,
            0,
            0,
            0,
            0,
            NativeMethods.HWND_MESSAGE,
            0,
            hInstance,
            0);

        Volatile.Write(ref _messageHwnd, hwnd);
        ready.TrySetResult(hwnd != 0);

        if (hwnd == 0)
        {
            LastWarning = $"CreateWindowExW failed ({Marshal.GetLastWin32Error()})";
            NativeMethods.UnregisterClassW(_className, hInstance);
            Volatile.Write(ref _pumpThreadId, 0);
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
            UnregisterAllOnLoopThread();
            Volatile.Write(ref _messageHwnd, 0);
            if (hwnd != 0)
            {
                NativeMethods.DestroyWindow(hwnd);
            }
            NativeMethods.UnregisterClassW(_className, hInstance);
            Volatile.Write(ref _pumpThreadId, 0);
            DrainPendingOpsAsFailed();
        }
    }

    private nint WindowProc(nint hwnd, uint msg, nuint wParam, nint lParam)
    {
        switch (msg)
        {
            case WmProcessPendingOps:
                ProcessPendingOpsOnLoopThread();
                return 0;

            case NativeMethods.WM_HOTKEY:
                int id = (int)wParam;
                if (id == HotkeyIdInsert || id == HotkeyIdCtrlAltI)
                {
                    ThreadPool.QueueUserWorkItem(_ => InsertHotkeyPressed?.Invoke(this, EventArgs.Empty));
                }
                return 0;
        }

        return NativeMethods.DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    private void ProcessPendingOpsOnLoopThread()
    {
        while (_pendingOps.TryDequeue(out PendingOp op))
        {
            switch (op.Kind)
            {
                case PendingOpKind.RegisterDefaults:
                    RegisterDefaultsOnLoopThread();
                    op.Completion.TrySetResult(true);
                    break;

                case PendingOpKind.UnregisterAll:
                    UnregisterAllOnLoopThread();
                    op.Completion.TrySetResult(true);
                    break;
            }
        }
    }

    private void DrainPendingOpsAsFailed()
    {
        while (_pendingOps.TryDequeue(out PendingOp op))
        {
            op.Completion.TrySetResult(false);
        }
    }

    private void RegisterDefaultsOnLoopThread()
    {
        UnregisterAllOnLoopThread();

        var warnings = new List<string>();
        IsInsertKeyRegistered = NativeMethods.RegisterHotKey(
            _messageHwnd,
            HotkeyIdInsert,
            NativeMethods.MOD_NOREPEAT,
            NativeMethods.VK_INSERT);

        if (!IsInsertKeyRegistered)
        {
            int err = Marshal.GetLastWin32Error();
            warnings.Add($"Insert hotkey registration failed (Win32 error {err})");
        }

        IsCtrlAltIRegistered = NativeMethods.RegisterHotKey(
            _messageHwnd,
            HotkeyIdCtrlAltI,
            NativeMethods.MOD_CONTROL | NativeMethods.MOD_ALT | NativeMethods.MOD_NOREPEAT,
            NativeMethods.VK_I);

        if (!IsCtrlAltIRegistered)
        {
            int err = Marshal.GetLastWin32Error();
            warnings.Add($"Ctrl+Alt+I hotkey registration failed (Win32 error {err})");
        }

        LastWarning = warnings.Count > 0 ? string.Join("; ", warnings) : null;
        if (LastWarning is not null)
        {
            Debug.WriteLine($"[GlobalHotkeyService] {LastWarning}");
        }
    }

    private void UnregisterAllOnLoopThread()
    {
        if (_messageHwnd == 0)
        {
            return;
        }

        if (IsInsertKeyRegistered)
        {
            _ = NativeMethods.UnregisterHotKey(_messageHwnd, HotkeyIdInsert);
            IsInsertKeyRegistered = false;
        }

        if (IsCtrlAltIRegistered)
        {
            _ = NativeMethods.UnregisterHotKey(_messageHwnd, HotkeyIdCtrlAltI);
            IsCtrlAltIRegistered = false;
        }
    }

    public void Dispose()
    {
        Thread? thread;
        uint tid;
        lock (_sync)
        {
            if (_disposed)
            {
                return;
            }
            _disposed = true;
            thread = _pumpThread;
            tid = Volatile.Read(ref _pumpThreadId);
        }

        if (tid != 0)
        {
            _ = NativeMethods.PostThreadMessageW(tid, NativeMethods.WM_QUIT, 0, 0);
        }

        if (thread is not null && thread.IsAlive && thread != Thread.CurrentThread)
        {
            thread.Join(TimeSpan.FromSeconds(2));
        }

        DrainPendingOpsAsFailed();
    }
}
