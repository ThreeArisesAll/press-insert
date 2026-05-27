# Platform Feature Equivalence Analysis Report

> Generated at: 2026-05-27
> Baseline: Windows implementation
> Target: macOS feature parity assessment
> Version: 0.2.24

## 1. Overview

This report provides a systematic deep-dive analysis of the feature gaps between the Windows and macOS implementations of Press Insert. The Windows implementation is used as the functional baseline and reference standard.

A total of **89 platform conditional compilation points** were identified across **10 core modules**. The gaps are classified into three severity levels:

| Level | Meaning | Count |
|-------|---------|-------|
| 🔴 Critical | Feature missing or behaviorally inconsistent, impacts core user experience | 8 |
| 🟡 Moderate | Feature degraded or insufficient precision, impacts specific scenarios | 6 |
| 🟢 Minor | Different implementation but functionally equivalent | 5 |

---

## 2. Module-by-Module Analysis

### 2.1 pi_trigger (Keyboard Trigger Listener) — 🔴 Critical

| Aspect | Windows | macOS | Severity |
|--------|---------|-------|----------|
| Listening mechanism | `SetWindowsHookExW` low-level keyboard hook | `rdev::grab` global keyboard grab + `listen` passive fallback | 🟢 |
| Enter key swallowing | ✅ Hook returns `LRESULT(1)` to block Enter | ⚠️ Only works in `can_swallow_enter=true` (grab mode); listen mode cannot swallow | 🔴 |
| Injected key filtering | ✅ `LLKHF_INJECTED_FLAG` filters programmatic key events | ❌ No filtering; simulated keys are also captured | 🔴 |
| Focus change detection | ✅ `GetForegroundWindow()` returns HWND (window-level) | ⚠️ `InsertTargetIdentity` (bundle ID / PID), application-level granularity | 🟡 |
| Capture suspension | ❌ Not needed (hook natively supports filtering) | ✅ `capture_suspended` + `InputCaptureSuspendGuard` | 🟢 |
| Idle buffer reset | ❌ None (cleared on window switch) | ✅ `BUFFER_IDLE_RESET` 8-second timeout | 🟡 |
| Modifier key tracking | `GetAsyncKeyState()` real-time query | `AtomicU8` bitmask manual KeyPress/KeyRelease tracking | 🟢 |
| Backspace simulation | `SendInput` single batch send | `rdev::simulate` + `osascript` dual fallback | 🟡 |
| TriggerJob structure | `foreground_hwnd: isize` (window handle) | `focus_target: Option<InsertTargetIdentity>` (application identity) | 🟡 |
| Shutdown mechanism | `PostThreadMessageW(WM_QUIT)` precise exit | `simulate(CapsLock)` wake + thread detach | 🟡 |

**Key differences explained:**

1. **Enter key swallowing**: The Windows hook can directly prevent the Enter key from reaching the target application after a trigger match. macOS's listen mode (passive) cannot prevent key delivery, causing users to see spurious newlines when not in grab mode.

2. **Injected key filtering**: Windows distinguishes real user keystrokes from programmatic ones via `LLKHF_INJECTED_FLAG`, preventing the app's own simulated Backspace from being re-captured. macOS lacks this mechanism, risking recursive capture of simulated Backspace events by pi_trigger.

**Source files:**

- `src-tauri/src/pi_trigger/windows_impl.rs` (411 lines, 12 functions)
- `src-tauri/src/pi_trigger/unix_impl.rs` (511 lines, 20 functions)

---

### 2.2 shortcut/foreground (Foreground Window Focus Management) — 🔴 Critical

| Aspect | Windows | macOS | Severity |
|--------|---------|-------|----------|
| Focus anchor rect | ✅ `GetWindowRect` gets precise pixel position | ❌ `get_previous_focus_anchor_rect` returns `None` | 🔴 |
| Monitor work area | ✅ `GetMonitorInfoW` gets display work area | ❌ `get_previous_focus_anchor_context` returns `None` | 🔴 |
| GUI thread focus handle | ✅ `GetGUIThreadInfo` gets precise focus control | ⚠️ Uses window title as focus_handle | 🟡 |
| Focus restoration | ✅ `SetForegroundWindow` + `AttachThreadInput` + `BringWindowToTop` + `SetFocus` (4 operations) | ⚠️ `activate_macos_application` (NSRunningApplication) + osascript Cmd+Tab fallback | 🔴 |
| Focus confirmation | ✅ `is_focus_confirmation_supported` checks HWND validity | ⚠️ Relies on `has_previous_window_focus` application-level comparison | 🟡 |
| Window ownership check | ✅ PID exact match | ⚠️ Window title contains `APP_WINDOW_TITLE_SUBSTR` | 🟡 |

**Key differences explained:**

1. **Focus anchor rect missing**: Windows can obtain the target window's precise pixel position and monitor work area for smart panel positioning. macOS returns `None` for both, meaning **the insert panel cannot be positioned based on the target window location on macOS**.

2. **Focus restoration precision**: Windows uses `AttachThreadInput` to attach input queues across threads, enabling precise focus restoration to a specific control. macOS uses `NSRunningApplication.activateWithOptions` which only activates at the application level, unable to restore focus to a specific window/control.

**Source files:**

- `src-tauri/src/shortcut/foreground.rs` (666 lines)
  - Windows: lines 4–198 (6 `#[cfg(windows)]` functions)
  - macOS: lines 297–650 (10 `#[cfg(target_os = "macos")]` functions)

---

### 2.3 shortcut/paste (Paste Simulation) — 🔴 Critical

| Aspect | Windows | macOS | Severity |
|--------|---------|-------|----------|
| Ctrl+Shift+V mode | ✅ Supports `PasteHotkeyMode::CtrlShiftV` | ❌ `_mode` parameter ignored, always executes Cmd+V | 🔴 |
| Alt+Tab simulation | ✅ `simulate_alt_tab_internal` fully implemented | ❌ Returns `Ok(())` with no actual operation | 🔴 |

**Key differences explained:**

1. **Ctrl+Shift+V missing**: Windows supports plain-text paste (Ctrl+Shift+V). macOS ignores this mode entirely. The macOS equivalent should be Cmd+Shift+Option+V (paste without formatting), but it is not implemented.

2. **Alt+Tab missing**: Windows may need Alt+Tab window switching during combo insert flows. macOS has this as a no-op, which may cause combo insert flows to behave incorrectly.

**Source files:**

- `src-tauri/src/shortcut/paste.rs`
  - Windows: lines 8–106 (Ctrl+V / Ctrl+Shift+V)
  - macOS: lines 108–127 (Cmd+V only)
  - Alt+Tab: lines 129–195 (Windows only)

---

### 2.4 shortcut/clipboard_ops (Clipboard Write Operations) — 🟡 Moderate

| Aspect | Windows | macOS | Severity |
|--------|---------|-------|----------|
| File list write | ✅ `clipboard_win::raw::set_file_list_with` (CF_HDROP) | ✅ NSPasteboard writeObjects + arboard fallback | 🟢 |
| Clipboard readiness check | ✅ `is_format_avail(CF_HDROP)` precise detection | ❌ `is_file_list_clipboard_ready()` hardcodes `true` | 🟡 |
| macOS native write | N/A | ✅ `copy_file_path_to_file_list_clipboard_macos_native` | 🟢 |
| Path canonicalization | Windows does not need `canonicalize` | ✅ macOS needs `canonicalize` to resolve symlinks | 🟢 |

**Key differences explained:**

`is_file_list_clipboard_ready()` hardcodes `true` on macOS, meaning after writing a file list to the clipboard, **macOS does not verify whether the clipboard is actually ready**, potentially causing incorrect clipboard content during paste.

**Source files:**

- `src-tauri/src/shortcut/clipboard_ops.rs`
  - Windows: lines 207–257 (CF_HDROP operations)
  - macOS: lines 121–205 (NSPasteboard + arboard cross-platform)

---

### 2.5 clipboard/manager (Clipboard Monitoring) — 🟡 Moderate

| Aspect | Windows | macOS | Severity |
|--------|---------|-------|----------|
| Change detection | ✅ `GetClipboardSequenceNumber` | ✅ `NSPasteboard.changeCount` | 🟢 |
| GIF detection | ✅ `check_for_gif()` prioritized before arboard | ⚠️ Inferred from file path via `read_macos_pasteboard_file_content` | 🟡 |
| Image fallback reading | ✅ PNG → WebP → DIB → Bitmap (4-level fallback) | ❌ arboard single path only | 🟡 |
| File content reading | ❌ Not supported (depends on clipboard format) | ✅ `read_macos_pasteboard_file_content` reads from NSURL | 🟢 |
| Video/audio clipboard | ❌ Not supported | ✅ Supported via file URL | 🟢 |

**Key differences explained:**

1. Windows has a comprehensive image format fallback chain (PNG → WebP → DIB → Bitmap). macOS relies solely on arboard, which may lose image data in certain clipboard formats.

2. macOS uniquely has `read_macos_pasteboard_file_content` that can read file URLs from the clipboard and auto-detect media types — a capability Windows lacks (reverse gap).

**Source files:**

- `src-tauri/src/clipboard/manager.rs`
  - Windows: `start_platform_monitoring` with sequence number optimization + GIF check
  - macOS: `start_platform_monitoring` with changeCount + file content reading

---

### 2.6 window (Window Management) — 🔴 Critical

| Aspect | Windows | macOS | Severity |
|--------|---------|-------|----------|
| Focus restore retry | ✅ 10 retries + temporary always-on-top focus boost | ❌ Single `set_focus()` call, no retry | 🔴 |
| AlwaysOnTop restore | ✅ `SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE)` | ⚠️ `window.show()` + `set_always_on_top(true)` | 🟡 |

**Key differences explained:**

Windows `restore_main_window_for_interaction` has a robust focus restoration mechanism: 10 retries, 35ms interval, temporary always-on-top boost starting from the 4th attempt. macOS only calls `set_focus()` once, **which is likely to fail when the window is obscured by other applications**.

**Source files:**

- `src-tauri/src/window.rs`
  - Windows: lines 225–299 (retry loop with focus boost)
  - macOS: lines 301–308 (single set_focus)

---

### 2.7 Other Modules — 🟢 Minor

| Module | Difference | Severity |
|--------|-----------|----------|
| **machine_id** | Windows: `wmic` + `reg`; macOS: `ioreg` + `sysctl`. Functionally equivalent | 🟢 |
| **file_utils** | Windows path case-insensitive (`to_ascii_lowercase`); macOS preserves original case | 🟢 |
| **data_exchange** | macOS additionally checks `./` path components; path format differences | 🟢 |
| **performance** | Memory usage returns `None` on both platforms (placeholder) | 🟢 |
| **zip.rs** | Memory detection: Windows `GlobalMemoryStatusEx`; macOS `libc::sysctlbyname` | 🟢 |

**Source files:**

- `src-tauri/src/machine_id.rs` (lines 40–184)
- `src-tauri/src/file_utils.rs` (line 222)
- `src-tauri/src/data_exchange.rs` (lines 1402–1514)
- `src-tauri/src/performance.rs` (lines 85–114)
- `src-tauri/src/data_exchange/zip.rs` (line 74)

---

### 2.8 Frontend Code — 🟢 Minor

| File | Difference | Severity |
|------|-----------|----------|
| `src/components/modals/settings/constants.ts` | `isMac` detection for Cmd/Ctrl shortcut labels | 🟢 |
| `src/components/modals/UserGuideModal.tsx` | Guide text Cmd/Ctrl adaptation | 🟢 |
| `src/components/LibraryDndContext.tsx` | Search shortcut Cmd+F / Ctrl+F | 🟢 |

---

## 3. Feature Equivalence Improvement Plan

### Priority P0 (Critical Feature Gaps — Must Fix)

| ID | Issue | Solution | Source File |
|----|-------|----------|-------------|
| P0-1 | macOS paste does not support Ctrl+Shift+V mode | Implement Cmd+Shift+Option+V in `simulate_paste_internal` macOS branch, or use osascript `keystroke "v" using {command down, shift down, option down}` | `src-tauri/src/shortcut/paste.rs:108-127` |
| P0-2 | macOS `simulate_alt_tab_internal` is a no-op | Implement macOS-equivalent Cmd+Tab window switching using `NSWorkspace.activateWithOptions` or osascript `keystroke tab using command down` | `src-tauri/src/shortcut/paste.rs:196-199` |
| P0-3 | macOS focus anchor rect returns None | Use `AXUIElement` API or `NSAccessibility` to get window position; alternatively use `CGWindowListCopyWindowInfo` to get window bounds | `src-tauri/src/shortcut/foreground.rs:297-445` |
| P0-4 | macOS window focus restore has no retry mechanism | Add retry loop referencing Windows implementation, with `NSRunningApplication.activateWithOptions` retries + delay waits | `src-tauri/src/window.rs:301-308` |

### Priority P1 (Feature Degradation — Should Fix)

| ID | Issue | Solution | Source File |
|----|-------|----------|-------------|
| P1-1 | macOS listen mode cannot swallow Enter key | When trigger is detected in listen mode, immediately simulate Backspace to delete the entered newline as compensation | `src-tauri/src/pi_trigger/unix_impl.rs:119-166` |
| P1-2 | macOS has no injected key filtering | In `handle_key_press`, detect rdev::grab callback context, or use timestamp/source to identify programmatic keys; alternatively verify `capture_suspended` flag covers all paths during simulate_backspace | `src-tauri/src/pi_trigger/unix_impl.rs:189-249` |
| P1-3 | macOS `is_file_list_clipboard_ready` hardcodes true | Use `NSPasteboard`'s `canReadObjectForClasses` or arboard's file list read to verify clipboard state | `src-tauri/src/shortcut/clipboard_ops.rs:259-262` |
| P1-4 | macOS clipboard image reading has no format fallback chain | Add `read_macos_pasteboard_image_fallback` method using `NSPasteboard`'s `dataForType:` to read TIFF/PNG native formats | `src-tauri/src/clipboard/manager.rs:176-180` |

### Priority P2 (Experience Optimization — Can Defer)

| ID | Issue | Solution | Source File |
|----|-------|----------|-------------|
| P2-1 | macOS focus restoration only reaches application level | Explore `AXUIElement` API for window-level focus restoration | `src-tauri/src/shortcut/foreground.rs:445-527` |
| P2-2 | macOS window ownership check relies on title matching | Use `NSRunningApplication.processIdentifier` to match current process PID | `src-tauri/src/shortcut/foreground.rs:156-196` |
| P2-3 | macOS GIF clipboard detection depends on file path | Add `NSPasteboard`'s `dataForType:` to directly detect GIF data format | `src-tauri/src/clipboard/manager.rs:345-357` |

---

## 4. Implementation Roadmap

```
Phase 1 (Core Parity) → P0-1, P0-2, P0-4
  ├─ paste.rs: Implement Cmd+Shift+V and Cmd+Tab
  ├─ window.rs: Add focus restore retry mechanism
  └─ Verify: combo insert flow works completely on macOS

Phase 2 (Precision Alignment) → P0-3, P1-1, P1-2
  ├─ foreground.rs: Implement macOS focus anchor rect
  ├─ unix_impl.rs: Fix Enter swallowing and injection filtering
  └─ Verify: Direct Insert trigger precision aligns with Windows

Phase 3 (Experience Parity) → P1-3, P1-4, P2-*
  ├─ clipboard_ops.rs: Implement clipboard readiness detection
  ├─ manager.rs: Add image format fallback chain
  └─ Verify: Clipboard monitoring stability aligns with Windows
```

---

## 5. Key Risk Notes

1. **macOS Accessibility Permissions**: P0-3 (focus anchor rect) and P2-1 (window-level focus restoration) depend on the `AXUIElement` API, which requires users to grant Accessibility permissions in System Settings. The current codebase already has `macos_accessibility_window_query_available()` detection, but it is not used on all code paths.

2. **rdev grab mode stability**: macOS `rdev::grab` may be unstable on certain system versions (permissions, sandbox restrictions). Listen mode serves as a degraded fallback but has limited functionality (P1-1). It is recommended to explicitly prompt users to grant Input Monitoring permissions at app launch.

3. **osascript latency**: macOS heavily uses `osascript` for key simulation (Backspace, paste), which has noticeable latency compared to Windows's native `SendInput` API. This may affect timing precision in combo insert flows.

4. **macOS reverse gaps**: The macOS implementation has some capabilities that Windows lacks, such as `read_macos_pasteboard_file_content` (reading media files from clipboard file URLs) and `copy_file_path_to_file_list_clipboard_macos_native` (native NSPasteboard file list writing). These are not tracked as gaps but should be preserved during alignment work.

---

## 6. Statistics Summary

| Metric | Value |
|--------|-------|
| Total `#[cfg]` points | 89 |
| Files with platform conditionals | 17 |
| Critical gaps (🔴) | 8 |
| Moderate gaps (🟡) | 6 |
| Minor differences (🟢) | 5 |
| P0 items | 4 |
| P1 items | 4 |
| P2 items | 3 |
| macOS-only code lines (pi_trigger) | 512 |
| Windows-only code lines (pi_trigger) | 411 |
| Delta | +101 (macOS) |
