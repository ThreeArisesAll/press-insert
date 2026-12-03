using System.Runtime.InteropServices;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;

namespace PressInsert.Win32;

/// <summary>
/// Pure Win32 notification-area (<c>Shell_NotifyIconW</c>) tray service with dynamic tooltip,
/// native Win32 context menu (<c>CreatePopupMenu</c>/<c>TrackPopupMenuEx</c>), and balloon notifications.
/// </summary>
public sealed class SystemTrayService : ISystemTrayService
{
    private const uint TrayIconId = 1;
    private const int CmdShowMain = 1001;
    private const int CmdModeNormal = 1002;
    private const int CmdModeMinimize = 1003;
    private const int CmdModeAlwaysOnTop = 1004;
    private const int CmdToggleAutoStart = 1005;
    private const int CmdQuit = 1006;

    private const uint WmInitTray = NativeMethods.WM_APP + 100;
    private const uint WmShowBalloon = NativeMethods.WM_APP + 103;

    private readonly object _sync = new();
    private readonly IAutoStartService? _autoStartService;
    private readonly NativeMethods.WndProc _wndProcDelegate;
    private readonly string _className;

    private Thread? _trayThread;
    private uint _trayThreadId;
    private nint _hwnd;
    private nint _hIcon;
    private bool _ownsIconHandle;
    private bool _iconAdded;
    private bool _disposed;

    private WindowBehavior _currentBehavior = WindowBehavior.Normal;
    private bool _autoStartEnabled;
    private string _pendingBalloonTitle = string.Empty;
    private string _pendingBalloonMessage = string.Empty;

    public event EventHandler? ShowMainWindowRequested;
    public event EventHandler? QuitRequested;
    public event EventHandler<WindowBehavior>? WindowBehaviorChangeRequested;

    /// <summary>
    /// Raised when the user toggles the "Launch at Startup" item in the tray context menu.
    /// </summary>
    public event EventHandler<bool>? AutoStartChangeRequested;

    public SystemTrayService(IAutoStartService? autoStartService = null)
    {
        _autoStartService = autoStartService;
        _wndProcDelegate = WindowProc;
        _className = $"PressInsertTraySink_{Guid.NewGuid():N}";
        if (_autoStartService is not null)
        {
            try
            {
                _autoStartEnabled = _autoStartService.IsEnabled();
            }
            catch
            {
                _autoStartEnabled = false;
            }
        }
    }

    public void Initialize(string? iconPath = null)
    {
        lock (_sync)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            if (_trayThread is not null && _trayThread.IsAlive)
            {
                return;
            }

            string? resolvedIconPath = ResolveIconPath(iconPath);
            var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _trayThread = new Thread(() => RunTrayLoop(resolvedIconPath, ready))
            {
                IsBackground = true,
                Name = "PressInsert-SystemTray",
            };
            _trayThread.SetApartmentState(ApartmentState.STA);
            _trayThread.Start();
            _ = ready.Task.Wait(TimeSpan.FromSeconds(3));
        }
    }

    public void UpdateTooltip(WindowBehavior mode)
    {
        nint hwnd;
        lock (_sync)
        {
            _currentBehavior = mode;
            hwnd = _hwnd;
        }

        if (hwnd != 0)
        {
            _ = NativeMethods.PostMessageW(hwnd, NativeMethods.WM_TRAY_UPDATE, 0, 0);
        }
    }

    public void UpdateAutoStartState(bool enabled)
    {
        lock (_sync)
        {
            _autoStartEnabled = enabled;
        }
    }

    public void ShowBalloonNotification(string title, string message)
    {
        nint hwnd;
        lock (_sync)
        {
            _pendingBalloonTitle = Truncate(title ?? string.Empty, 63);
            _pendingBalloonMessage = Truncate(message ?? string.Empty, 255);
            hwnd = _hwnd;
        }

        if (hwnd != 0)
        {
            _ = NativeMethods.PostMessageW(hwnd, WmShowBalloon, 0, 0);
        }
    }

    public static string FormatTooltip(WindowBehavior mode) => mode switch
    {
        WindowBehavior.Minimize => "PressInsert · Minimize to Tray",
        WindowBehavior.AlwaysOnTop => "PressInsert · Always on Top",
        _ => "PressInsert · Normal",
    };

    private static string? ResolveIconPath(string? requestedPath)
    {
        if (!string.IsNullOrWhiteSpace(requestedPath) && File.Exists(requestedPath))
        {
            return requestedPath;
        }

        string defaultAsset = Path.Combine(AppContext.BaseDirectory, "Assets", "icon.ico");
        return File.Exists(defaultAsset) ? defaultAsset : null;
    }

    private void RunTrayLoop(string? iconPath, TaskCompletionSource<bool> ready)
    {
        _trayThreadId = NativeMethods.GetCurrentThreadId();
        nint hInstance = NativeMethods.GetModuleHandleW(null);

        var wc = new NativeMethods.WNDCLASSEXW
        {
            cbSize = (uint)Marshal.SizeOf<NativeMethods.WNDCLASSEXW>(),
            lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcDelegate),
            hInstance = hInstance,
            lpszClassName = _className,
        };

        if (NativeMethods.RegisterClassExW(ref wc) == 0)
        {
            ready.TrySetResult(false);
            return;
        }

        // Hidden top-level ownerless window (NOT HWND_MESSAGE, because TrackPopupMenuEx needs a real top-level owner).
        _hwnd = NativeMethods.CreateWindowExW(
            0,
            _className,
            "PressInsertTrayHost",
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            hInstance,
            0);

        if (_hwnd == 0)
        {
            NativeMethods.UnregisterClassW(_className, hInstance);
            ready.TrySetResult(false);
            return;
        }

        LoadTrayIcon(iconPath);
        // Signal readiness before calling Shell_NotifyIconW so the message pump is active
        // and Initialize() never blocks the UI thread if explorer shell takes time to reply.
        ready.TrySetResult(true);
        _ = NativeMethods.PostMessageW(_hwnd, WmInitTray, 0, 0);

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
            RemoveNotifyIcon();
            if (_ownsIconHandle && _hIcon != 0)
            {
                NativeMethods.DestroyIcon(_hIcon);
                _hIcon = 0;
                _ownsIconHandle = false;
            }
            if (_hwnd != 0)
            {
                NativeMethods.DestroyWindow(_hwnd);
                _hwnd = 0;
            }
            NativeMethods.UnregisterClassW(_className, hInstance);
            _trayThreadId = 0;
        }
    }

    private void LoadTrayIcon(string? iconPath)
    {
        if (!string.IsNullOrWhiteSpace(iconPath))
        {
            nint loaded = NativeMethods.LoadImageW(
                0,
                iconPath,
                NativeMethods.IMAGE_ICON,
                0,
                0,
                NativeMethods.LR_LOADFROMFILE | NativeMethods.LR_DEFAULTSIZE);
            if (loaded != 0)
            {
                _hIcon = loaded;
                _ownsIconHandle = true;
                return;
            }
        }

        _hIcon = NativeMethods.LoadIconW(0, NativeMethods.IDI_APPLICATION);
        _ownsIconHandle = false;
    }

    private void AddNotifyIcon()
    {
        WindowBehavior mode;
        lock (_sync)
        {
            mode = _currentBehavior;
        }

        var data = CreateNotifyIconData(
            NativeMethods.NIF_MESSAGE | NativeMethods.NIF_ICON | NativeMethods.NIF_TIP | NativeMethods.NIF_SHOWTIP,
            FormatTooltip(mode));

        _iconAdded = NativeMethods.Shell_NotifyIconW(NativeMethods.NIM_ADD, ref data);
        if (_iconAdded)
        {
            data.uTimeoutOrVersion = NativeMethods.NOTIFYICON_VERSION_4;
            _ = NativeMethods.Shell_NotifyIconW(NativeMethods.NIM_SETVERSION, ref data);
        }
    }

    private void ModifyTooltipOnTrayThread()
    {
        if (!_iconAdded)
        {
            return;
        }

        WindowBehavior mode;
        lock (_sync)
        {
            mode = _currentBehavior;
        }

        var data = CreateNotifyIconData(NativeMethods.NIF_TIP | NativeMethods.NIF_SHOWTIP, FormatTooltip(mode));
        _ = NativeMethods.Shell_NotifyIconW(NativeMethods.NIM_MODIFY, ref data);
    }

    private void ShowBalloonOnTrayThread()
    {
        if (!_iconAdded)
        {
            return;
        }

        string title;
        string message;
        lock (_sync)
        {
            title = _pendingBalloonTitle;
            message = _pendingBalloonMessage;
        }

        var data = CreateNotifyIconData(NativeMethods.NIF_INFO, string.Empty);
        data.szInfoTitle = title;
        data.szInfo = message;
        data.dwInfoFlags = NativeMethods.NIIF_INFO;
        _ = NativeMethods.Shell_NotifyIconW(NativeMethods.NIM_MODIFY, ref data);
    }

    private void RemoveNotifyIcon()
    {
        if (!_iconAdded || _hwnd == 0)
        {
            return;
        }

        var data = CreateNotifyIconData(0, string.Empty);
        _ = NativeMethods.Shell_NotifyIconW(NativeMethods.NIM_DELETE, ref data);
        _iconAdded = false;
    }

    private NativeMethods.NOTIFYICONDATAW CreateNotifyIconData(uint flags, string tip) => new()
    {
        cbSize = (uint)Marshal.SizeOf<NativeMethods.NOTIFYICONDATAW>(),
        hWnd = _hwnd,
        uID = TrayIconId,
        uFlags = flags,
        uCallbackMessage = NativeMethods.WM_TRAYICON,
        hIcon = _hIcon,
        szTip = Truncate(tip, 127),
        szInfo = string.Empty,
        szInfoTitle = string.Empty,
    };

    private nint WindowProc(nint hwnd, uint msg, nuint wParam, nint lParam)
    {
        switch (msg)
        {
            case WmInitTray:
                if (!_iconAdded)
                {
                    AddNotifyIcon();
                }
                return 0;

            case NativeMethods.WM_TRAY_UPDATE:
                ModifyTooltipOnTrayThread();
                return 0;

            case WmShowBalloon:
                ShowBalloonOnTrayThread();
                return 0;

            case NativeMethods.WM_TRAYICON:
                // With NOTIFYICON_VERSION_4, low word of lParam carries the mouse/select message.
                uint trayEvent = (uint)((ulong)lParam & 0xFFFF);
                if (trayEvent is NativeMethods.WM_LBUTTONUP or NativeMethods.WM_LBUTTONDBLCLK)
                {
                    ThreadPool.QueueUserWorkItem(_ => ShowMainWindowRequested?.Invoke(this, EventArgs.Empty));
                }
                else if (trayEvent is NativeMethods.WM_RBUTTONUP or NativeMethods.WM_CONTEXTMENU)
                {
                    ShowContextMenu(hwnd);
                }
                return 0;
        }

        return NativeMethods.DefWindowProcW(hwnd, msg, wParam, lParam);
    }

    private void ShowContextMenu(nint hwnd)
    {
        WindowBehavior currentMode;
        bool autoStart;
        lock (_sync)
        {
            currentMode = _currentBehavior;
            autoStart = _autoStartService is not null ? SafeReadAutoStart(_autoStartService) : _autoStartEnabled;
            _autoStartEnabled = autoStart;
        }

        nint hMenu = NativeMethods.CreatePopupMenu();
        nint hBehaviorSub = NativeMethods.CreatePopupMenu();
        if (hMenu == 0 || hBehaviorSub == 0)
        {
            if (hBehaviorSub != 0) NativeMethods.DestroyMenu(hBehaviorSub);
            if (hMenu != 0) NativeMethods.DestroyMenu(hMenu);
            return;
        }

        bool submenuAttached = false;
        try
        {
            NativeMethods.AppendMenuW(
                hBehaviorSub,
                NativeMethods.MF_STRING | (currentMode == WindowBehavior.Normal ? NativeMethods.MF_CHECKED : NativeMethods.MF_UNCHECKED),
                CmdModeNormal,
                "Normal");
            NativeMethods.AppendMenuW(
                hBehaviorSub,
                NativeMethods.MF_STRING | (currentMode == WindowBehavior.Minimize ? NativeMethods.MF_CHECKED : NativeMethods.MF_UNCHECKED),
                CmdModeMinimize,
                "Minimize to Tray");
            NativeMethods.AppendMenuW(
                hBehaviorSub,
                NativeMethods.MF_STRING | (currentMode == WindowBehavior.AlwaysOnTop ? NativeMethods.MF_CHECKED : NativeMethods.MF_UNCHECKED),
                CmdModeAlwaysOnTop,
                "Always on Top");

            NativeMethods.AppendMenuW(hMenu, NativeMethods.MF_STRING, CmdShowMain, "Show Main Window");
            submenuAttached = NativeMethods.AppendMenuW(hMenu, NativeMethods.MF_POPUP, (nuint)(nint)hBehaviorSub, "Window Behavior");
            NativeMethods.AppendMenuW(
                hMenu,
                NativeMethods.MF_STRING | (autoStart ? NativeMethods.MF_CHECKED : NativeMethods.MF_UNCHECKED),
                CmdToggleAutoStart,
                "Launch at Startup");
            NativeMethods.AppendMenuW(hMenu, NativeMethods.MF_SEPARATOR, 0, null);
            NativeMethods.AppendMenuW(hMenu, NativeMethods.MF_STRING, CmdQuit, "Quit");

            NativeMethods.GetCursorPos(out NativeMethods.POINT pt);
            // Required by Win32 Shell documentation so clicking outside dismisses the popup menu cleanly.
            _ = NativeMethods.SetForegroundWindow(hwnd);
            int cmd = NativeMethods.TrackPopupMenuEx(
                hMenu,
                NativeMethods.TPM_LEFTALIGN | NativeMethods.TPM_BOTTOMALIGN | NativeMethods.TPM_RIGHTBUTTON | NativeMethods.TPM_RETURNCMD | NativeMethods.TPM_NONOTIFY,
                pt.X,
                pt.Y,
                hwnd,
                0);
            _ = NativeMethods.PostMessageW(hwnd, 0, 0, 0);

            DispatchMenuCommand(cmd, autoStart);
        }
        finally
        {
            if (!submenuAttached)
            {
                NativeMethods.DestroyMenu(hBehaviorSub);
            }
            // Destroying parent menu automatically destroys any attached submenu.
            NativeMethods.DestroyMenu(hMenu);
        }
    }

    private void DispatchMenuCommand(int cmd, bool previousAutoStart)
    {
        switch (cmd)
        {
            case CmdShowMain:
                ThreadPool.QueueUserWorkItem(_ => ShowMainWindowRequested?.Invoke(this, EventArgs.Empty));
                break;

            case CmdModeNormal:
                UpdateTooltip(WindowBehavior.Normal);
                ThreadPool.QueueUserWorkItem(_ => WindowBehaviorChangeRequested?.Invoke(this, WindowBehavior.Normal));
                break;

            case CmdModeMinimize:
                UpdateTooltip(WindowBehavior.Minimize);
                ThreadPool.QueueUserWorkItem(_ => WindowBehaviorChangeRequested?.Invoke(this, WindowBehavior.Minimize));
                break;

            case CmdModeAlwaysOnTop:
                UpdateTooltip(WindowBehavior.AlwaysOnTop);
                ThreadPool.QueueUserWorkItem(_ => WindowBehaviorChangeRequested?.Invoke(this, WindowBehavior.AlwaysOnTop));
                break;

            case CmdToggleAutoStart:
                bool next = !previousAutoStart;
                lock (_sync)
                {
                    _autoStartEnabled = next;
                }
                if (_autoStartService is not null)
                {
                    try
                    {
                        _autoStartService.SetEnabled(next);
                    }
                    catch
                    {
                        // Surface requested state to host app even if registry write fails.
                    }
                }
                ThreadPool.QueueUserWorkItem(_ => AutoStartChangeRequested?.Invoke(this, next));
                break;

            case CmdQuit:
                ThreadPool.QueueUserWorkItem(_ => QuitRequested?.Invoke(this, EventArgs.Empty));
                break;
        }
    }

    private static bool SafeReadAutoStart(IAutoStartService service)
    {
        try
        {
            return service.IsEnabled();
        }
        catch
        {
            return false;
        }
    }

    private static string Truncate(string value, int maxLength) =>
        value.Length <= maxLength ? value : value[..maxLength];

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
            thread = _trayThread;
            tid = _trayThreadId;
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
}
