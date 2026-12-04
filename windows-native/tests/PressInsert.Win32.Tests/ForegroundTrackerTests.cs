using PressInsert.Core.Contracts;
using Xunit;

namespace PressInsert.Win32.Tests;

public sealed class ForegroundTrackerTests
{
    [Theory]
    [InlineData("WindowsTerminal.exe", true)]
    [InlineData("windowsterminal.exe", true)]
    [InlineData(@"C:\Program Files\WindowsApps\wt\WindowsTerminal.exe", true)]
    [InlineData("kitty.exe", true)]
    [InlineData("alacritty.exe", true)]
    [InlineData("ConEmu.exe", true)]
    [InlineData("ConEmu64.exe", true)]
    [InlineData("wezterm-gui.exe", true)]
    [InlineData("hyper.exe", true)]
    [InlineData("WindowsTerminal", true)]
    [InlineData("notepad.exe", false)]
    [InlineData("Code.exe", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void IsTerminalProcess_MatchesUpstreamListCaseInsensitively(string? processName, bool expected)
    {
        using var tracker = new ForegroundTracker();
        Assert.Equal(expected, tracker.IsTerminalProcess(processName));
    }

    [Theory]
    [InlineData("{\"hwnd\": 123456, \"pid\": 4321}", 123456, 4321u, true)]
    [InlineData("{\"hwnd\": \"0x1E240\", \"pid\": 4321}", 123456, 4321u, true)]
    [InlineData("123456", 123456, 0u, true)]
    [InlineData("0x1E240", 123456, 0u, true)]
    [InlineData("4321|123456", 123456, 4321u, true)]
    [InlineData("{\"hwnd\": 0}", 0, 0u, false)]
    [InlineData("not-a-handle", 0, 0u, false)]
    [InlineData("", 0, 0u, false)]
    public void TryParseE2ETargetState_HandlesJsonDecimalHexAndPipeFormats(
        string raw,
        long expectedHwnd,
        uint expectedPid,
        bool expectedOk)
    {
        bool ok = ForegroundTracker.TryParseE2ETargetState(raw, out nint hwnd, out uint pid);
        Assert.Equal(expectedOk, ok);
        if (expectedOk)
        {
            Assert.Equal((nint)expectedHwnd, hwnd);
            Assert.Equal(expectedPid, pid);
        }
    }

    [Fact]
    public void LiveForegroundCaptureAndLifecycle_SucceedsSafely()
    {
        using var tracker = new ForegroundTracker();
        tracker.Start();

        TargetWindowSnapshot fg = tracker.CaptureForegroundWindow();
        Assert.False(tracker.IsOwnProcessWindow(0));

        // On an interactive Windows desktop a foreground window exists; even if headless/locked this must never throw.
        if (fg.HasRestorableHandle)
        {
            Assert.True(fg.ProcessId > 0);
            Assert.NotEqual(FocusTargetKind.None, fg.TargetKind);

            ScreenRect? workArea = tracker.TryGetMonitorWorkArea(fg.WindowHandle);
            Assert.NotNull(workArea);
            Assert.True(workArea!.Width > 0 && workArea.Height > 0);

            ScreenRect? rect = tracker.TryGetCaretOrFocusRect(fg);
            Assert.NotNull(rect);
            Assert.True(rect!.Width > 0 && rect.Height > 0);
        }

        tracker.Stop();
    }

    [Fact]
    public void HasTargetFocusAndRestoreFocus_RejectMismatchedProcessIdOnLiveHwnd()
    {
        // Deterministic check on a real Win32 window created in this process
        nint tempHwnd = Interop.NativeMethods.CreateWindowExW(
            0,
            "STATIC",
            "PressInsertPidCheck",
            0,
            0,
            0,
            0,
            0,
            Interop.NativeMethods.HWND_MESSAGE,
            0,
            0,
            0);
        Assert.NotEqual(nint.Zero, tempHwnd);
        try
        {
            uint ownPid = (uint)Environment.ProcessId;
            Assert.True(ForegroundTracker.IsWindowOwnedByExpectedPid(tempHwnd, ownPid));
            Assert.False(ForegroundTracker.IsWindowOwnedByExpectedPid(tempHwnd, ownPid + 1));
        }
        finally
        {
            _ = Interop.NativeMethods.DestroyWindow(tempHwnd);
        }

        using var tracker = new ForegroundTracker();
        TargetWindowSnapshot fg = tracker.CaptureForegroundWindow();
        if (!fg.HasRestorableHandle || fg.ProcessId == 0 || tracker.IsOwnProcessWindow(fg.WindowHandle))
        {
            return;
        }

        // Same HWND, but mismatched PID (simulates OS recycling a closed window's HWND).
        TargetWindowSnapshot recycledTarget = fg with { ProcessId = fg.ProcessId + 1 };
        Assert.False(tracker.HasTargetFocus(recycledTarget));
        Assert.False(tracker.RestoreFocus(recycledTarget));
    }
}
