using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using PressInsert.Core.Contracts;

namespace PressInsert.App.Services;

/// <summary>
/// Persists, clamps, and restores WPF window bounds against live multi-monitor working areas,
/// and centers detached windows (such as TemplateVariablesWindow) on a target monitor.
/// </summary>
public static class WindowGeometryHelper
{
    private const uint MonitorDefaultToNearest = 0x00000002;

    public const double DefaultMainWidth = 800;
    public const double DefaultMainHeight = 960;
    public const double MinMainWidth = 560;
    public const double MinMainHeight = 560;

    /// <summary>
    /// Computes clamped window bounds strictly fitting inside <paramref name="workArea"/>
    /// (including compact displays such as 1920x1080 at 150% scaling = 1280x672 DIP work area).
    /// </summary>
    public static Rect ComputeClampedBounds(WindowGeometry? geometry, Rect workArea)
    {
        var availableW = Math.Max(320, workArea.Width);
        var availableH = Math.Max(320, workArea.Height);
        var effectiveMinW = Math.Min(MinMainWidth, availableW);
        var effectiveMinH = Math.Min(MinMainHeight, availableH);

        if (geometry is null || geometry.Width <= 0 || geometry.Height <= 0)
        {
            var marginW = availableW > effectiveMinW + 40 ? 40 : 0;
            var marginH = availableH > effectiveMinH + 40 ? 40 : 0;
            var width = Math.Clamp(DefaultMainWidth, effectiveMinW, Math.Max(effectiveMinW, availableW - marginW));
            var height = Math.Clamp(DefaultMainHeight, effectiveMinH, Math.Max(effectiveMinH, availableH - marginH));
            var left = workArea.Left + Math.Max(0, (availableW - width) / 2.0);
            var top = workArea.Top + Math.Max(0, (availableH - height) / 2.0);
            return new Rect(left, top, width, height);
        }

        var clampedWidth = Math.Clamp(geometry.Width, effectiveMinW, availableW);
        var clampedHeight = Math.Clamp(geometry.Height, effectiveMinH, availableH);

        var maxLeft = Math.Max(workArea.Left, workArea.Right - clampedWidth);
        var maxTop = Math.Max(workArea.Top, workArea.Bottom - clampedHeight);

        var clampedLeft = Math.Clamp(geometry.X, workArea.Left, maxLeft);
        var clampedTop = Math.Clamp(geometry.Y, workArea.Top, maxTop);
        return new Rect(clampedLeft, clampedTop, clampedWidth, clampedHeight);
    }

    public static void ApplyClampedGeometry(Window window, WindowGeometry? geometry)
    {
        var workArea = geometry is { Width: > 0, Height: > 0 }
            ? GetMonitorWorkAreaForDipRect(geometry.X, geometry.Y, geometry.Width, geometry.Height, window)
            : SystemParameters.WorkArea;

        var bounds = ComputeClampedBounds(geometry, workArea);
        window.MinWidth = Math.Min(MinMainWidth, Math.Max(320, workArea.Width));
        window.MinHeight = Math.Min(MinMainHeight, Math.Max(320, workArea.Height));
        window.Width = bounds.Width;
        window.Height = bounds.Height;
        window.Left = bounds.Left;
        window.Top = bounds.Top;
    }

    public static WindowGeometry CaptureGeometry(Window window)
    {
        var rect = window.WindowState == WindowState.Normal
            ? new Rect(window.Left, window.Top, window.Width, window.Height)
            : window.RestoreBounds;

        return new WindowGeometry(
            (int)Math.Round(rect.X),
            (int)Math.Round(rect.Y),
            (int)Math.Round(Math.Max(MinMainWidth, rect.Width)),
            (int)Math.Round(Math.Max(MinMainHeight, rect.Height)));
    }

    public static void CenterOnMonitorWorkArea(Window window, ScreenRect? physicalWorkArea)
    {
        var dpi = VisualTreeHelper.GetDpi(window);
        var scaleX = dpi.DpiScaleX > 0 ? dpi.DpiScaleX : 1.0;
        var scaleY = dpi.DpiScaleY > 0 ? dpi.DpiScaleY : 1.0;

        Rect workAreaDip;
        if (physicalWorkArea is { Width: > 0, Height: > 0 })
        {
            workAreaDip = new Rect(
                physicalWorkArea.X / scaleX,
                physicalWorkArea.Y / scaleY,
                physicalWorkArea.Width / scaleX,
                physicalWorkArea.Height / scaleY);
        }
        else
        {
            workAreaDip = SystemParameters.WorkArea;
        }

        var width = window.ActualWidth > 0 ? window.ActualWidth : window.Width;
        var height = window.ActualHeight > 0 ? window.ActualHeight : window.Height;
        if (double.IsNaN(width) || width <= 0) width = 460;
        if (double.IsNaN(height) || height <= 0) height = 360;

        window.Left = workAreaDip.Left + Math.Max(0, (workAreaDip.Width - width) / 2.0);
        window.Top = workAreaDip.Top + Math.Max(0, (workAreaDip.Height - height) / 2.0);
    }

    public static nint GetHandle(Window window) => new WindowInteropHelper(window).Handle;

    /// <summary>
    /// Reliably brings a WPF window to the foreground and grants keyboard focus even when
    /// activated from a background global hotkey or low-level keyboard hook callback.
    /// </summary>
    public static void ForceForegroundActivate(Window window)
    {
        if (window is null) return;

        var hwnd = GetHandle(window);
        if (hwnd == nint.Zero)
        {
            window.Activate();
            return;
        }

        if (window.WindowState == WindowState.Minimized)
        {
            window.WindowState = WindowState.Normal;
            _ = ShowWindow(hwnd, SwRestore);
        }

        var foregroundHwnd = GetForegroundWindow();
        var currentThreadId = GetCurrentThreadId();
        uint foregroundThreadId = foregroundHwnd != nint.Zero
            ? GetWindowThreadProcessId(foregroundHwnd, out _)
            : 0;

        var attached = false;
        try
        {
            if (foregroundThreadId != 0 && foregroundThreadId != currentThreadId)
            {
                attached = AttachThreadInput(foregroundThreadId, currentThreadId, true);
            }

            _ = BringWindowToTop(hwnd);
            if (!SetForegroundWindow(hwnd))
            {
                // Fallback nudge when Windows foreground lock rejects SetForegroundWindow
                SwitchToThisWindow(hwnd, true);
                var wasTopmost = window.Topmost;
                window.Topmost = true;
                _ = BringWindowToTop(hwnd);
                _ = SetForegroundWindow(hwnd);
                if (!wasTopmost)
                {
                    window.Topmost = false;
                }
            }
        }
        finally
        {
            if (attached)
            {
                _ = AttachThreadInput(foregroundThreadId, currentThreadId, false);
            }
        }

        window.Activate();
    }

    private static Rect GetMonitorWorkAreaForDipRect(double x, double y, double w, double h, Visual visual)
    {
        try
        {
            var dpi = VisualTreeHelper.GetDpi(visual);
            var sx = dpi.DpiScaleX > 0 ? dpi.DpiScaleX : 1.0;
            var sy = dpi.DpiScaleY > 0 ? dpi.DpiScaleY : 1.0;

            var rect = new NativeRect
            {
                Left = (int)Math.Round(x * sx),
                Top = (int)Math.Round(y * sy),
                Right = (int)Math.Round((x + w) * sx),
                Bottom = (int)Math.Round((y + h) * sy),
            };

            var hMonitor = MonitorFromRect(ref rect, MonitorDefaultToNearest);
            if (hMonitor != nint.Zero)
            {
                var info = new MonitorInfo { cbSize = (uint)Marshal.SizeOf<MonitorInfo>() };
                if (GetMonitorInfoW(hMonitor, ref info))
                {
                    var wa = info.rcWork;
                    return new Rect(
                        wa.Left / sx,
                        wa.Top / sy,
                        (wa.Right - wa.Left) / sx,
                        (wa.Bottom - wa.Top) / sy);
                }
            }
        }
        catch
        {
            // Fall back to primary work area.
        }

        return SystemParameters.WorkArea;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MonitorInfo
    {
        public uint cbSize;
        public NativeRect rcMonitor;
        public NativeRect rcWork;
        public uint dwFlags;
    }

    private const int SwRestore = 9;

    [DllImport("user32.dll")]
    private static extern nint MonitorFromRect(ref NativeRect lprc, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetMonitorInfoW(nint hMonitor, ref MonitorInfo lpmi);

    [DllImport("user32.dll")]
    private static extern nint GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(nint hWnd, out uint processId);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, [MarshalAs(UnmanagedType.Bool)] bool fAttach);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTop(nint hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(nint hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindow(nint hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern void SwitchToThisWindow(nint hWnd, [MarshalAs(UnmanagedType.Bool)] bool fAltTab);
}
