using System.Runtime.InteropServices;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;

namespace PressInsert.Win32;

/// <summary>
/// DWM and Win32 window-chrome helper using <c>RtlGetVersion</c> for true OS build detection.
/// Enables Mica and rounded corners on Windows 11 while gracefully falling back on Windows 10 / Server 2022.
/// </summary>
public sealed class DwmHelper : IDwmHelper
{
    private static readonly Lazy<uint> CachedOsBuild = new(QueryTrueOsBuildNumber);

    /// <summary>
    /// True Windows OS build number obtained via <c>ntdll!RtlGetVersion</c> (immune to compatibility shims).
    /// </summary>
    public uint OsBuildNumber => CachedOsBuild.Value;

    /// <summary>
    /// Windows 11 21H2+ (Build 22000+) supports rounded corners and Windows 11 chrome.
    /// </summary>
    public bool IsWindows11OrLater => OsBuildNumber >= 22000;

    /// <summary>
    /// Windows 11 22H2+ (Build 22621+) supports <c>DWMWA_SYSTEMBACKDROP_TYPE</c> (Mica / Transient Acrylic).
    /// </summary>
    public bool SupportsMicaBackdrop => OsBuildNumber >= 22621;

    public void ApplyWindowChrome(nint hwnd, bool isDarkTheme, bool enableMica = true, bool roundedCorners = true)
    {
        if (hwnd == 0 || !NativeMethods.IsWindow(hwnd))
        {
            return;
        }

        ApplyImmersiveDarkMode(hwnd, isDarkTheme);

        if (IsWindows11OrLater)
        {
            int cornerPref = roundedCorners ? NativeMethods.DWMWCP_ROUND : NativeMethods.DWMWCP_DEFAULT;
            _ = NativeMethods.DwmSetWindowAttribute(
                hwnd,
                NativeMethods.DWMWA_WINDOW_CORNER_PREFERENCE,
                ref cornerPref,
                sizeof(int));
        }

        if (SupportsMicaBackdrop)
        {
            int backdrop = enableMica ? NativeMethods.DWMSBT_MAINWINDOW : NativeMethods.DWMSBT_AUTO;
            _ = NativeMethods.DwmSetWindowAttribute(
                hwnd,
                NativeMethods.DWMWA_SYSTEMBACKDROP_TYPE,
                ref backdrop,
                sizeof(int));
        }
    }

    public void ApplyImmersiveDarkMode(nint hwnd, bool isDarkTheme)
    {
        if (hwnd == 0 || !NativeMethods.IsWindow(hwnd))
        {
            return;
        }

        int enabled = isDarkTheme ? 1 : 0;
        int hr = NativeMethods.DwmSetWindowAttribute(
            hwnd,
            NativeMethods.DWMWA_USE_IMMERSIVE_DARK_MODE,
            ref enabled,
            sizeof(int));

        if (hr != 0)
        {
            // Fallback for Windows 10 1809–1909 (attribute 19)
            _ = NativeMethods.DwmSetWindowAttribute(
                hwnd,
                NativeMethods.DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1,
                ref enabled,
                sizeof(int));
        }
    }

    public void MakeNoActivateToolWindow(nint hwnd)
    {
        if (hwnd == 0 || !NativeMethods.IsWindow(hwnd))
        {
            return;
        }

        nint exStyle = NativeMethods.GetWindowLongPtr(hwnd, NativeMethods.GWL_EXSTYLE);
        nint updated = (exStyle | NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_TOPMOST)
            & ~NativeMethods.WS_EX_APPWINDOW;

        _ = NativeMethods.SetWindowLongPtr(hwnd, NativeMethods.GWL_EXSTYLE, updated);
        _ = NativeMethods.SetWindowPos(
            hwnd,
            NativeMethods.HWND_TOPMOST,
            0,
            0,
            0,
            0,
            NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_FRAMECHANGED);
    }

    private static uint QueryTrueOsBuildNumber()
    {
        var info = new NativeMethods.OSVERSIONINFOEXW
        {
            dwOSVersionInfoSize = (uint)Marshal.SizeOf<NativeMethods.OSVERSIONINFOEXW>(),
        };

        if (NativeMethods.RtlGetVersion(ref info) == 0 && info.dwBuildNumber > 0)
        {
            return info.dwBuildNumber;
        }

        return (uint)Environment.OSVersion.Version.Build;
    }
}
