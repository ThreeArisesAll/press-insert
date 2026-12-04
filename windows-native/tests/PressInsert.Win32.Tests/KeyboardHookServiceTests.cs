using System.Text;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;
using Xunit;

namespace PressInsert.Win32.Tests;

public sealed class KeyboardHookServiceTests
{
    [Fact]
    public void ProcessKeyEvent_DetectsTriggerSwallowsEnterAndResetsBuffer()
    {
        using var hook = new KeyboardHookService(new StubRapidParser(), idleResetSeconds: 8);
        DateTimeOffset now = DateTimeOffset.UtcNow;
        nint targetHwnd = new(0x1001);

        Assert.False(hook.ProcessKeyEvent(0, '*', false, false, targetHwnd, false, now, out _));
        Assert.False(hook.ProcessKeyEvent(0, '-', false, false, targetHwnd, false, now, out _));
        Assert.False(hook.ProcessKeyEvent(0, '4', false, false, targetHwnd, false, now, out _));
        Assert.False(hook.ProcessKeyEvent(0, '2', false, false, targetHwnd, false, now, out _));

        bool swallowed = hook.ProcessKeyEvent(
            NativeMethods.VK_RETURN,
            null,
            isInjected: false,
            isShortcutModifierPressed: false,
            foregroundHwnd: targetHwnd,
            isOwnProcessForeground: false,
            now,
            out DirectTriggerDetectedEventArgs? detected);

        Assert.True(swallowed);
        Assert.NotNull(detected);
        Assert.Equal(targetHwnd, detected!.ForegroundHwnd);
        Assert.Equal("*-", detected.Expression.Prefix);
        Assert.Equal(4, detected.Expression.TriggerCharCount);
        Assert.Equal(string.Empty, hook.GetBufferSnapshotForTesting());
    }

    [Fact]
    public void ProcessKeyEvent_ClearsOnWindowSwitchIdleTimeoutOwnProcessAndSupportsBackspace()
    {
        using var hook = new KeyboardHookService(new StubRapidParser(), idleResetSeconds: 8);
        DateTimeOffset t0 = DateTimeOffset.UtcNow;
        nint hwndA = new(0x2001);
        nint hwndB = new(0x2002);

        // Type "*-12", backspace -> "*-1"
        hook.ProcessKeyEvent(0, '*', false, false, hwndA, false, t0, out _);
        hook.ProcessKeyEvent(0, '-', false, false, hwndA, false, t0, out _);
        hook.ProcessKeyEvent(0, '1', false, false, hwndA, false, t0, out _);
        hook.ProcessKeyEvent(0, '2', false, false, hwndA, false, t0, out _);
        hook.ProcessKeyEvent(NativeMethods.VK_BACK, null, false, false, hwndA, false, t0, out _);
        Assert.Equal("*-1", hook.GetBufferSnapshotForTesting());

        // Switching foreground window clears stale buffer
        hook.ProcessKeyEvent(0, '9', false, false, hwndB, false, t0.AddSeconds(1), out _);
        Assert.Equal("9", hook.GetBufferSnapshotForTesting());

        // Idle timeout (> 8s) clears buffer before appending next char
        hook.ProcessKeyEvent(0, '-', false, false, hwndB, false, t0.AddSeconds(10), out _);
        Assert.Equal("-", hook.GetBufferSnapshotForTesting());

        // Own process foreground clears buffer
        hook.ProcessKeyEvent(0, 'a', false, false, hwndB, isOwnProcessForeground: true, t0.AddSeconds(11), out _);
        Assert.Equal(string.Empty, hook.GetBufferSnapshotForTesting());
    }

    [Fact]
    public void ProcessKeyEvent_RespectsInjectedFilterModifiersAndSuspendCapture()
    {
        using var hook = new KeyboardHookService(new StubRapidParser(), idleResetSeconds: 8)
        {
            AllowInjectedEvents = false,
        };
        DateTimeOffset now = DateTimeOffset.UtcNow;
        nint hwnd = new(0x3001);

        // Injected keys ignored by default
        hook.ProcessKeyEvent(0, '*', isInjected: true, false, hwnd, false, now, out _);
        Assert.Equal(string.Empty, hook.GetBufferSnapshotForTesting());

        // Allowing injected keys lets them through
        hook.AllowInjectedEvents = true;
        hook.ProcessKeyEvent(0, '*', isInjected: true, false, hwnd, false, now, out _);
        Assert.Equal("*", hook.GetBufferSnapshotForTesting());

        // Shortcut modifiers (Ctrl/Alt/Win) skipped
        hook.ProcessKeyEvent(0, 'c', isInjected: false, isShortcutModifierPressed: true, hwnd, false, now, out _);
        Assert.Equal("*", hook.GetBufferSnapshotForTesting());

        // Nested SuspendCapture guards suppress capture completely
        using (hook.SuspendCapture())
        {
            using (hook.SuspendCapture())
            {
                hook.ProcessKeyEvent(0, '-', false, false, hwnd, false, now, out _);
                Assert.Equal("*", hook.GetBufferSnapshotForTesting());
            }
            // Still suspended while outer guard is held
            hook.ProcessKeyEvent(0, '-', false, false, hwnd, false, now, out _);
            Assert.Equal("*", hook.GetBufferSnapshotForTesting());
        }

        // Resumed after all guards disposed
        hook.ProcessKeyEvent(0, '-', false, false, hwnd, false, now, out _);
        Assert.Equal("*-", hook.GetBufferSnapshotForTesting());
    }

    [Fact]
    public void UpdateModifierState_TracksFifoShiftAndShortcutModifiersAcrossKeyDownAndKeyUp()
    {
        using var hook = new KeyboardHookService(new StubRapidParser());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LSHIFT, isKeyDown: true));
        Assert.True(hook.IsShiftActive());
        Assert.False(hook.IsShortcutModifierActive());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LSHIFT, isKeyDown: false));
        Assert.False(hook.IsShiftActive());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LCONTROL, isKeyDown: true));
        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LMENU, isKeyDown: true));
        Assert.True(hook.IsShortcutModifierActive());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LMENU, isKeyDown: false));
        Assert.True(hook.IsShortcutModifierActive()); // Ctrl still held

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LCONTROL, isKeyDown: false));
        Assert.False(hook.IsShortcutModifierActive());

        // Non-modifier keys must return false so HookCallback processes them normally.
        Assert.False(hook.UpdateModifierState(NativeMethods.VK_RETURN, isKeyDown: true));
    }

    [Fact]
    public void UpdateModifierState_GenericModifierDownReleasedByLeftModifierUpDoesNotStick()
    {
        using var hook = new KeyboardHookService(new StubRapidParser());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_CONTROL, isKeyDown: true));
        Assert.True(hook.IsShortcutModifierActive());
        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LCONTROL, isKeyDown: false));
        Assert.False(hook.IsShortcutModifierActive());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_SHIFT, isKeyDown: true));
        Assert.True(hook.IsShiftActive());
        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LSHIFT, isKeyDown: false));
        Assert.False(hook.IsShiftActive());

        Assert.True(hook.UpdateModifierState(NativeMethods.VK_MENU, isKeyDown: true));
        Assert.True(hook.IsShortcutModifierActive());
        Assert.True(hook.UpdateModifierState(NativeMethods.VK_LMENU, isKeyDown: false));
        Assert.False(hook.IsShortcutModifierActive());
    }

    [Fact]
    public void MapVirtualKeyToChar_DecodesDirectInsertSymbolsAndUnicodePackets()
    {
        // Standard US/zh-CN hardware VKs for Direct Insert trigger symbols (-, _, =, +, *)
        Assert.Equal('-', KeyboardHookService.MapVirtualKeyToChar(0xBD, 0, shiftPressed: false, foregroundHwnd: 0));
        Assert.Equal('_', KeyboardHookService.MapVirtualKeyToChar(0xBD, 0, shiftPressed: true, foregroundHwnd: 0));
        Assert.Equal('=', KeyboardHookService.MapVirtualKeyToChar(0xBB, 0, shiftPressed: false, foregroundHwnd: 0));
        Assert.Equal('+', KeyboardHookService.MapVirtualKeyToChar(0xBB, 0, shiftPressed: true, foregroundHwnd: 0));
        Assert.Equal('*', KeyboardHookService.MapVirtualKeyToChar(0x38, 0, shiftPressed: true, foregroundHwnd: 0));

        // KEYEVENTF_UNICODE (VK_PACKET = 0xE7) passes UTF-16 code unit via scanCode
        Assert.Equal('*', KeyboardHookService.MapVirtualKeyToChar(0xE7, '*', shiftPressed: false, foregroundHwnd: 0));
        Assert.Equal('_', KeyboardHookService.MapVirtualKeyToChar(0xE7, '_', shiftPressed: false, foregroundHwnd: 0));
        Assert.Null(KeyboardHookService.MapVirtualKeyToChar(0xE7, '\r', shiftPressed: false, foregroundHwnd: 0));
    }

    [Fact]
    public void StartAndStop_InstallsAndUnhooksRealLowLevelKeyboardHook()
    {
        using var hook = new KeyboardHookService(new StubRapidParser());
        hook.Start();
        Assert.True(hook.IsInstalled);

        hook.Stop();
        Assert.False(hook.IsInstalled);
    }

    private sealed class StubRapidParser : IRapidExpressionParser
    {
        public ParsedTriggerExpression? ExtractDirectTrigger(string buffer)
        {
            foreach (string prefix in PressInsertConstants.TriggerPrefixes)
            {
                int idx = buffer.LastIndexOf(prefix, StringComparison.Ordinal);
                if (idx < 0) continue;
                string expr = buffer[(idx + prefix.Length)..];
                if (long.TryParse(expr, out long id) && id > 0)
                {
                    return new ParsedTriggerExpression(prefix, [RapidToken.FromId(id)], prefix.Length + expr.Length);
                }
            }
            return null;
        }

        public IReadOnlyList<RapidToken>? ParseExpression(string expression) => null;
        public bool IsValidRapidAlias(string? alias, out string? errorMessage) { errorMessage = null; return true; }

        public string AppendBufferCharWithLimit(string buffer, char ch, int maxUtf8Bytes = 128)
        {
            string next = buffer + ch;
            while (Encoding.UTF8.GetByteCount(next) > maxUtf8Bytes && next.Length > 0)
            {
                next = next[1..];
            }
            return next;
        }
    }
}
