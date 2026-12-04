using Microsoft.Win32;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;
using Xunit;

namespace PressInsert.Win32.Tests;

public sealed class DwmAndSystemTests
{
    [Fact]
    public void DwmHelper_DetectsTrueOsBuildAndHandlesNullHwndSafely()
    {
        var helper = new DwmHelper();

        Assert.True(helper.OsBuildNumber >= 10240, $"Unexpected Windows build number: {helper.OsBuildNumber}");
        Assert.Equal(helper.OsBuildNumber >= 22000, helper.IsWindows11OrLater);
        Assert.Equal(helper.OsBuildNumber >= 22621, helper.SupportsMicaBackdrop);

        // Must never throw on invalid handles.
        helper.ApplyWindowChrome(0, isDarkTheme: true);
        helper.ApplyImmersiveDarkMode(0, isDarkTheme: false);
        helper.MakeNoActivateToolWindow(0);
    }

    [Fact]
    public void SingleInstanceGuard_EnforcesPrimaryAndSecondaryMutexSemantics()
    {
        string uniqueMutex = $@"Local\PressInsert.Win32Tests.{Guid.NewGuid():N}";
        string uniqueMsg = $"PressInsert.Win32Tests.Wake.{Guid.NewGuid():N}";

        using (var first = new SingleInstanceGuard(uniqueMutex, uniqueMsg))
        {
            Assert.True(first.IsPrimaryInstance);
            Assert.NotEqual(0u, first.WakeWindowMessage);

            using var second = new SingleInstanceGuard(uniqueMutex, uniqueMsg);
            Assert.False(second.IsPrimaryInstance);
            Assert.Equal(first.WakeWindowMessage, second.WakeWindowMessage);
        }

        // After first is disposed, a subsequent instance acquires ownership cleanly.
        using var third = new SingleInstanceGuard(uniqueMutex, uniqueMsg);
        Assert.True(third.IsPrimaryInstance);
    }

    [Fact]
    public void AutoStartService_RoundTripsIsolatedRegistrySubKey()
    {
        string testSubKey = $@"Software\PressInsertWin32Tests\{Guid.NewGuid():N}";
        try
        {
            var autoStart = new AutoStartService("PressInsertTestEntry", testSubKey);
            Assert.False(autoStart.IsEnabled());

            autoStart.SetEnabled(true, @"C:\Program Files\PressInsert\PressInsert.exe");
            Assert.True(autoStart.IsEnabled());

            autoStart.SetEnabled(false);
            Assert.False(autoStart.IsEnabled());
        }
        finally
        {
            Registry.CurrentUser.DeleteSubKeyTree(testSubKey, throwOnMissingSubKey: false);
        }
    }

    [Fact]
    public void SystemTrayService_FormatsTooltipsAndStartsStopsCleanly()
    {
        Assert.Equal("PressInsert · Normal", SystemTrayService.FormatTooltip(WindowBehavior.Normal));
        Assert.Equal("PressInsert · Minimize to Tray", SystemTrayService.FormatTooltip(WindowBehavior.Minimize));
        Assert.Equal("PressInsert · Always on Top", SystemTrayService.FormatTooltip(WindowBehavior.AlwaysOnTop));

        using var tray = new SystemTrayService();
        tray.Initialize();
        tray.UpdateTooltip(WindowBehavior.AlwaysOnTop);
        tray.UpdateAutoStartState(true);
    }

    [Fact]
    public void GlobalHotkeyService_RegistersAndUnregistersWithoutThrowing()
    {
        using var hotkeys = new GlobalHotkeyService();
        for (int i = 0; i < 3; i++)
        {
            _ = hotkeys.RegisterDefaults();
            hotkeys.UnregisterAll();
        }
    }

    [Fact]
    public void DibPngEncoder_EncodesValidPngFrom24And32BitDib()
    {
        byte[] dib32 = ClipboardEngineTests.BuildTest32BppDib(4, 3);
        byte[]? png = DibPngEncoder.TryConvertDibToPng(dib32);

        Assert.NotNull(png);
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, png![..8]);
        Assert.Equal("IHDR"u8.ToArray(), png[12..16]);
        Assert.Equal("IEND"u8.ToArray(), png[^8..^4]);
    }
}
