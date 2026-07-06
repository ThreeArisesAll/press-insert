//! Foreground-window tracking and focus restoration.
//!
//! Captures the identity (title, process, window/focus handles) of the
//! frontmost window *before* an insert so focus can be returned to it
//! afterwards. Platform backends:
//! * Windows — `GetForegroundWindow` / `GetWindowThreadProcessId` / HWND.
//! * macOS — `CGWindowList` / `NSWorkspace` / AXObserver for focus-change
//!   callbacks.

// Module declarations — each platform module is only compiled on its target.
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

use crate::insert_session::{ForegroundWindowInfo, ShortcutGlobalState};
use crate::shortcut::types::APP_WINDOW_TITLE_SUBSTR;
use crate::ErrorContext;

// ---------------------------------------------------------------------------
// Shared functions (compiled on all platforms)
// ---------------------------------------------------------------------------

pub(crate) fn is_foreground_window_owned_by_app(foreground_info: &ForegroundWindowInfo) -> bool {
    #[cfg(windows)]
    {
        if let Some(process_name) = &foreground_info.process_name {
            if let Some(pid_str) = process_name.strip_prefix("PID: ") {
                if let Ok(pid) = pid_str.trim().parse::<u32>() {
                    if pid == std::process::id() {
                        return true;
                    }
                }
            }
        }
    }

    if let Some(title) = &foreground_info.window_title {
        return title.to_ascii_lowercase().contains(APP_WINDOW_TITLE_SUBSTR);
    }

    false
}

pub(crate) fn update_insert_target_window_from_observed(
    state: &ShortcutGlobalState,
    observed: ForegroundWindowInfo,
    log_prefix: &str,
) -> Result<ForegroundWindowInfo, String> {
    let mut insert_target_window_guard = state
        .insert_target_window
        .lock()
        .context("Failed to lock insert target window")?;

    if is_foreground_window_owned_by_app(&observed) {
        if let Some(existing) = insert_target_window_guard.clone() {
            tracing::debug!(context = log_prefix, title = ?existing.window_title, "Observed app window as foreground, preserving previous target");
            return Ok(existing);
        }
    }

    *insert_target_window_guard = Some(observed.clone());
    Ok(observed)
}

pub(crate) fn insert_target_window_snapshot(
    state: &ShortcutGlobalState,
) -> Result<Option<ForegroundWindowInfo>, String> {
    Ok(state
        .insert_target_window
        .lock()
        .context("Failed to lock insert_target_window")?
        .clone())
}

pub(crate) fn ensure_focus_on_insert_target_window(state: &ShortcutGlobalState, log_prefix: &str) {
    if let Ok(insert_target_window) = state
        .insert_target_window
        .lock()
        .context("Failed to lock insert_target_window")
    {
        let insert_target_window = insert_target_window.clone();
        if let Some(prev_win) = insert_target_window {
            if let Some(handle) = &prev_win.window_handle {
                tracing::debug!(context = log_prefix, handle = %handle, focus = ?prev_win.focus_handle, "Ensuring focus on insert target window");
                let _ = restore_focus_to_insert_target_window(handle, prev_win.focus_handle.as_deref());
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Platform dispatching — each cfg evaluates to exactly one set of functions
// ---------------------------------------------------------------------------

#[cfg(windows)]
pub use windows::get_foreground_window_info_internal;
#[cfg(windows)]
pub use windows::restore_focus_to_insert_target_window;
#[cfg(windows)]
pub(crate) use windows::{
    get_focus_anchor_rect_from_handle, get_monitor_work_area_from_handle, get_window_info_for_hwnd,
    has_insert_target_window_focus, is_focus_confirmation_supported,
};

#[cfg(target_os = "macos")]
pub use macos::get_foreground_window_info_internal;
#[cfg(target_os = "macos")]
pub use macos::restore_focus_to_insert_target_window;
#[cfg(target_os = "macos")]
pub(crate) use macos::{
    capture_frontmost_window_id, get_focus_anchor_rect_from_handle,
    get_monitor_work_area_from_handle, has_insert_target_window_focus, is_focus_confirmation_supported,
    macos_front_window_title_for_pid,
};

// ---------------------------------------------------------------------------
// Terminal app detection for paste shortcut auto-selection
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
const TERMINAL_BUNDLE_IDS: &[&str] = &[
    "com.googlecode.iterm2",
    "net.kovidgoyal.kitty",
    "org.alacritty",
    "com.apple.Terminal",
    "dev.warp.Warp-Stable",
    "co.zeit.hyper",
    "io.wez.wezterm",
    "com.mitchellh.ghostty",
];

#[cfg(windows)]
const TERMINAL_EXE_NAMES: &[&str] = &[
    "WindowsTerminal.exe",
    "kitty.exe",
    "alacritty.exe",
    "ConEmu.exe",
    "ConEmu64.exe",
    "wezterm-gui.exe",
    "hyper.exe",
];

/// Detect whether the foreground app is a terminal that requires
/// `Ctrl+Shift+V` for paste instead of `Ctrl+V`.
#[cfg(target_os = "macos")]
pub(crate) fn is_foreground_terminal_app() -> bool {
    macos::is_foreground_terminal_app(TERMINAL_BUNDLE_IDS)
}

#[cfg(windows)]
pub(crate) fn is_foreground_terminal_app() -> bool {
    windows::is_foreground_terminal_app(TERMINAL_EXE_NAMES)
}

/// Check if a focus target key or window handle corresponds to a known
/// terminal application.
///
/// Accepts the following formats (all used by different parts of the insert
/// pipeline):
/// - `focus:bundle:com.apple.Terminal#wid:<u32>` — Phase 2 target key (P1-3)
/// - `focus:bundle:com.apple.Terminal` — target key (app-level only)
/// - `bundle:com.apple.Terminal` — `ForegroundWindowInfo.window_handle`
/// - `bundle:com.apple.Terminal#wid:<u32>` — `focus_handle` (P1-3)
///
/// On **macOS**, extracts the bundle ID and checks it against
/// [`TERMINAL_BUNDLE_IDS`].
///
/// On **Windows**, the window handle is a raw HWND pointer (e.g. `0x1234`)
/// and does not carry the executable name, so this function always returns
/// `false`. Callers that need reliable terminal detection on Windows should
/// use [`is_foreground_terminal_app`] at paste time. The `\r`-only
/// sanitization baseline (applied when `target_is_terminal == false`) still
/// protects against Windows `\r\n` line-ending injection.
pub(crate) fn is_terminal_target(target_key: Option<&str>) -> bool {
    let Some(key) = target_key else {
        return false;
    };

    // Strip "focus:" prefix if present (target key format used by
    // PendingTemplateJob and InsertTargetIdentity).
    let handle = key.strip_prefix("focus:").unwrap_or(key);

    #[cfg(target_os = "macos")]
    {
        // Extract bundle ID from "bundle:<id>", stripping any "#wid:<u32>"
        // window-level suffix (P1-3 fix) by splitting on '#'.
        let bundle_id = handle
            .strip_prefix("bundle:")
            .map(|s| s.split('#').next().unwrap_or(s))
            .unwrap_or("");
        if bundle_id.is_empty() {
            return false;
        }
        TERMINAL_BUNDLE_IDS
            .iter()
            .any(|id| id.eq_ignore_ascii_case(bundle_id))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = handle;
        false
    }
}

// ---------------------------------------------------------------------------
// Default implementations (non-Windows, non-macOS)
// ---------------------------------------------------------------------------

#[cfg(not(any(windows, target_os = "macos")))]
pub fn restore_focus_to_insert_target_window(
    _window_handle: &str,
    _focus_handle: Option<&str>,
) -> Result<(), String> {
    Err("This platform is unsupported by PressInsert.".to_string())
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn get_foreground_window_info_internal() -> ForegroundWindowInfo {
    ForegroundWindowInfo {
        window_title: Some("Unsupported platform".to_string()),
        process_name: None,
        window_handle: None,
        focus_handle: None,
        window_id: None,
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn has_insert_target_window_focus(_state: &ShortcutGlobalState) -> bool {
    false
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn is_focus_confirmation_supported(_state: &ShortcutGlobalState) -> bool {
    false
}

// ---------------------------------------------------------------------------
// Tests (shared across all platforms; platform-specific tests live in the
// respective submodules)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::insert_session::ShortcutGlobalState;

    // -------------------------------------------------------------------
    // is_foreground_window_owned_by_app
    // -------------------------------------------------------------------

    #[test]
    fn app_window_detected_by_title_substring() {
        let info = ForegroundWindowInfo {
            window_title: Some("PressInsert \u{2014} Dashboard".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };
        assert!(
            is_foreground_window_owned_by_app(&info),
            "window title containing 'pressinsert' should be detected as app-owned"
        );
    }

    #[test]
    fn app_window_detected_by_case_insensitive_title() {
        let info = ForegroundWindowInfo {
            window_title: Some("PRESSINSERT".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };
        assert!(
            is_foreground_window_owned_by_app(&info),
            "case-insensitive title match should detect app window"
        );
    }

    #[test]
    fn external_window_not_detected_as_app() {
        let info = ForegroundWindowInfo {
            window_title: Some("Visual Studio Code".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };
        assert!(
            !is_foreground_window_owned_by_app(&info),
            "external window should not be detected as app-owned"
        );
    }

    #[test]
    fn no_title_no_process_not_detected_as_app() {
        let info = ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };
        assert!(
            !is_foreground_window_owned_by_app(&info),
            "window with no identifying info should not be detected as app"
        );
    }

    // -------------------------------------------------------------------
    // insert_target_window_snapshot
    // -------------------------------------------------------------------

    #[test]
    fn insert_target_window_snapshot_returns_none_when_empty() {
        let state = ShortcutGlobalState::new();
        let result = insert_target_window_snapshot(&state).expect("snapshot should succeed");
        assert!(
            result.is_none(),
            "empty state should return None for insert target window"
        );
    }

    #[test]
    fn insert_target_window_snapshot_returns_stored_value() {
        let state = ShortcutGlobalState::new();
        let window = ForegroundWindowInfo {
            window_title: Some("TestApp".to_string()),
            process_name: Some("com.test.app".to_string()),
            window_handle: Some("bundle:com.test.app".to_string()),
            focus_handle: None,
            window_id: None,
        };
        *state.insert_target_window.lock().expect("lock should succeed") = Some(window);

        let result = insert_target_window_snapshot(&state).expect("snapshot should succeed");
        let stored = result.expect("snapshot should return stored window");
        assert_eq!(stored.window_title, Some("TestApp".to_string()));
        assert_eq!(stored.process_name, Some("com.test.app".to_string()));
        assert_eq!(
            stored.window_handle,
            Some("bundle:com.test.app".to_string())
        );
        assert_eq!(stored.focus_handle, None);
    }

    // -------------------------------------------------------------------
    // update_insert_target_window_from_observed
    // -------------------------------------------------------------------

    #[test]
    fn update_stores_external_window_as_previous() {
        let state = ShortcutGlobalState::new();
        let external = ForegroundWindowInfo {
            window_title: Some("Safari".to_string()),
            process_name: Some("com.apple.Safari".to_string()),
            window_handle: Some("bundle:com.apple.Safari".to_string()),
            focus_handle: None,
            window_id: None,
        };

        let result = update_insert_target_window_from_observed(&state, external.clone(), "[test]")
            .expect("update should succeed");
        assert_eq!(result.window_title, external.window_title);

        let stored = insert_target_window_snapshot(&state).expect("snapshot should succeed");
        assert_eq!(
            stored.unwrap().window_title,
            external.window_title,
            "external window should be stored as previous"
        );
    }

    #[test]
    fn update_preserves_existing_when_observed_is_app_window() {
        let state = ShortcutGlobalState::new();
        let external = ForegroundWindowInfo {
            window_title: Some("Safari".to_string()),
            process_name: Some("com.apple.Safari".to_string()),
            window_handle: Some("bundle:com.apple.Safari".to_string()),
            focus_handle: None,
            window_id: None,
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };

        update_insert_target_window_from_observed(&state, external.clone(), "[test]")
            .expect("first update should succeed");

        let result = update_insert_target_window_from_observed(&state, app_window, "[test]")
            .expect("second update should succeed");
        assert_eq!(
            result.window_title, external.window_title,
            "app window observation should preserve existing external window"
        );
    }

    #[test]
    fn update_overwrites_when_no_existing_and_observed_is_app_window() {
        let state = ShortcutGlobalState::new();
        let app_window = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };

        let result = update_insert_target_window_from_observed(&state, app_window.clone(), "[test]")
            .expect("update should succeed");
        assert_eq!(
            result.window_title, app_window.window_title,
            "app window should be stored when no insert target window exists"
        );
    }

    // -------------------------------------------------------------------
    // is_terminal_target
    // -------------------------------------------------------------------

    #[cfg(target_os = "macos")]
    #[test]
    fn is_terminal_target_detects_terminal_bundle_id() {
        assert!(is_terminal_target(Some("bundle:com.apple.Terminal")));
        assert!(is_terminal_target(Some("bundle:com.googlecode.iterm2")));
        assert!(is_terminal_target(Some("bundle:net.kovidgoyal.kitty")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn is_terminal_target_detects_terminal_with_focus_prefix() {
        assert!(is_terminal_target(Some("focus:bundle:com.apple.Terminal")));
        assert!(is_terminal_target(Some(
            "focus:bundle:com.apple.Terminal#window:server1"
        )));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn is_terminal_target_detects_terminal_with_window_suffix() {
        assert!(is_terminal_target(Some(
            "bundle:com.apple.Terminal#window:server1"
        )));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn is_terminal_target_rejects_non_terminal_bundle_id() {
        assert!(!is_terminal_target(Some("bundle:com.apple.Safari")));
        assert!(!is_terminal_target(Some("bundle:com.google.Chrome")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn is_terminal_target_rejects_non_bundle_handle() {
        assert!(!is_terminal_target(Some("pid:12345")));
        assert!(!is_terminal_target(Some("0x1234")));
    }

    #[test]
    fn is_terminal_target_returns_false_for_none() {
        assert!(!is_terminal_target(None));
    }
}
