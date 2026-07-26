//! Foreground-window tracking and focus restoration.
//!
//! Captures the identity (title, process, window/focus handles) of the
//! frontmost window *before* an insert so focus can be returned to it
//! afterwards. Platform backends:
//! * Windows — `GetForegroundWindow` / `GetWindowThreadProcessId` / HWND.
//! * macOS — `CGWindowList` / `NSWorkspace` activation notifications.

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
    if let Some(process_name) = &foreground_info.process_name {
        if let Some(pid_str) = process_name.strip_prefix("PID: ") {
            if let Ok(pid) = pid_str.trim().parse::<u32>() {
                // A captured PID is authoritative. Do not fall back to the
                // mutable window title when the PID belongs to another app:
                // an external document can legitimately contain
                // "PressInsert" in its title.
                return pid == std::process::id();
            }
        }
    }

    if let Some(title) = &foreground_info.window_title {
        return title.to_ascii_lowercase().contains(APP_WINDOW_TITLE_SUBSTR);
    }

    false
}

pub(crate) const TARGET_APPLICATION_UNAVAILABLE_MESSAGE: &str =
    "Target application is unavailable. Focus the destination application, then return to PressInsert and try again.";
pub(crate) const TARGET_APPLICATION_FOCUS_FAILED_MESSAGE: &str =
    "Could not focus the target application. Insert was cancelled to avoid pasting into the wrong app.";

pub(crate) fn validate_insert_target(
    target_application: Option<&ForegroundWindowInfo>,
) -> Result<&ForegroundWindowInfo, String> {
    let target_application =
        target_application.ok_or_else(|| TARGET_APPLICATION_UNAVAILABLE_MESSAGE.to_string())?;
    let has_restorable_handle = target_application
        .window_handle
        .as_deref()
        .map(str::trim)
        .map(|handle| !handle.is_empty())
        .unwrap_or(false);

    if is_foreground_window_owned_by_app(target_application) || !has_restorable_handle {
        return Err(TARGET_APPLICATION_UNAVAILABLE_MESSAGE.to_string());
    }

    Ok(target_application)
}

pub(crate) fn update_target_application_from_observed(
    state: &ShortcutGlobalState,
    observed: ForegroundWindowInfo,
    log_prefix: &str,
) -> Result<ForegroundWindowInfo, String> {
    let direct_insert_active = state
        .active_insert_session
        .lock()
        .context("Failed to lock insert session")?
        .as_ref()
        .map(|session| session.owner == crate::insert_session::InsertSessionOwner::DirectInsert)
        .unwrap_or(false);
    let mut target_application_guard = state
        .target_application
        .lock()
        .context("Failed to lock target application")?;

    if direct_insert_active {
        if let Some(existing) = target_application_guard.clone() {
            tracing::debug!(
                context = log_prefix,
                title = ?existing.window_title,
                "Direct Insert is active, preserving its trigger-time target"
            );
            return Ok(existing);
        }

        tracing::warn!(
            context = log_prefix,
            "Direct Insert is active without a trigger-time target; foreground update ignored"
        );
        return Ok(observed);
    }

    let observed_is_app = is_foreground_window_owned_by_app(&observed);
    let observed_has_restorable_target = observed
        .window_handle
        .as_deref()
        .map(str::trim)
        .map(|handle| !handle.is_empty())
        .unwrap_or(false);

    if observed_is_app || !observed_has_restorable_target {
        if let Some(existing) = target_application_guard.clone() {
            tracing::debug!(
                context = log_prefix,
                title = ?existing.window_title,
                observed_is_app,
                observed_has_restorable_target,
                "Foreground observation is not a valid external target, preserving previous target"
            );
            return Ok(existing);
        }

        // App-owned or incomplete observations are never valid paste
        // destinations. Return the observation for diagnostic callers, but
        // leave target_application unset so insertion fails closed.
        tracing::warn!(
            context = log_prefix,
            observed_is_app,
            observed_has_restorable_target,
            "No valid external target application is available"
        );
        return Ok(observed);
    }

    *target_application_guard = Some(observed.clone());
    tracing::debug!(
        context = log_prefix,
        title = ?observed.window_title,
        handle = ?observed.window_handle,
        "Updated target application from external foreground activation"
    );
    Ok(observed)
}

pub(crate) fn ensure_focus_on_target_application(
    target_application: &ForegroundWindowInfo,
    log_prefix: &str,
) -> Result<(), String> {
    let target_application = validate_insert_target(Some(target_application))?;
    let handle = target_application
        .window_handle
        .as_deref()
        .map(str::trim)
        .filter(|handle| !handle.is_empty())
        .ok_or_else(|| TARGET_APPLICATION_UNAVAILABLE_MESSAGE.to_string())?;

    tracing::debug!(
        context = log_prefix,
        handle,
        focus = ?target_application.focus_handle,
        "Ensuring focus on target application"
    );
    restore_focus_to_target_application(handle, target_application.focus_handle.as_deref())
}

// ---------------------------------------------------------------------------
// Platform dispatching — each cfg evaluates to exactly one set of functions
// ---------------------------------------------------------------------------

#[cfg(windows)]
pub use windows::get_foreground_window_info_internal;
#[cfg(windows)]
pub use windows::restore_focus_to_target_application;
#[cfg(windows)]
pub(crate) use windows::{
    get_focus_anchor_rect_from_handle, get_monitor_work_area_from_handle, get_window_info_for_hwnd,
    has_target_application_focus, start_target_application_tracker,
    stop_target_application_tracker,
};

#[cfg(target_os = "macos")]
pub use macos::get_foreground_window_info_internal;
#[cfg(target_os = "macos")]
pub use macos::restore_focus_to_target_application;
#[cfg(target_os = "macos")]
pub(crate) use macos::{
    capture_frontmost_window_id, get_focus_anchor_rect_from_handle,
    get_monitor_work_area_from_handle, has_target_application_focus,
    macos_front_window_title_for_pid, start_target_application_tracker,
    stop_target_application_tracker,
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
// Tests (shared across all platforms; platform-specific tests live in the
// respective submodules)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::insert_session::{
        begin_insert_session_atomic, clear_insert_session, InsertSessionOwner, ShortcutGlobalState,
    };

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
    fn external_pid_is_authoritative_even_when_title_mentions_pressinsert() {
        let external_pid = if std::process::id() == u32::MAX {
            u32::MAX - 1
        } else {
            std::process::id() + 1
        };
        let info = ForegroundWindowInfo {
            window_title: Some("PressInsert integration notes".to_string()),
            process_name: Some(format!("PID: {external_pid}")),
            window_handle: Some("external-handle".to_string()),
            focus_handle: None,
            window_id: None,
        };
        assert!(
            !is_foreground_window_owned_by_app(&info),
            "a different captured PID must not be overridden by title text"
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
    // target_application_snapshot
    // -------------------------------------------------------------------

    #[test]
    fn target_application_snapshot_returns_none_when_empty() {
        let state = ShortcutGlobalState::new();
        let result = state.target_application_snapshot();
        assert!(
            result.is_none(),
            "empty state should return None for target application"
        );
    }

    #[test]
    fn target_application_snapshot_returns_stored_value() {
        let state = ShortcutGlobalState::new();
        let window = ForegroundWindowInfo {
            window_title: Some("TestApp".to_string()),
            process_name: Some("com.test.app".to_string()),
            window_handle: Some("bundle:com.test.app".to_string()),
            focus_handle: None,
            window_id: None,
        };
        *state
            .target_application
            .lock()
            .expect("lock should succeed") = Some(window);

        let result = state.target_application_snapshot();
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
    // update_target_application_from_observed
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

        let result = update_target_application_from_observed(&state, external.clone(), "[test]")
            .expect("update should succeed");
        assert_eq!(result.window_title, external.window_title);

        let stored = state.target_application_snapshot();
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

        update_target_application_from_observed(&state, external.clone(), "[test]")
            .expect("first update should succeed");

        let result = update_target_application_from_observed(&state, app_window, "[test]")
            .expect("second update should succeed");
        assert_eq!(
            result.window_title, external.window_title,
            "app window observation should preserve existing external window"
        );
    }

    #[test]
    fn update_leaves_target_empty_when_observed_is_app_window() {
        let state = ShortcutGlobalState::new();
        let app_window = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };

        let result = update_target_application_from_observed(&state, app_window.clone(), "[test]")
            .expect("update should succeed");
        assert_eq!(
            result.window_title, app_window.window_title,
            "caller should still receive the observation for diagnostics"
        );
        assert!(
            state.target_application_snapshot().is_none(),
            "the app's own window must never become a paste target"
        );
    }

    #[test]
    fn update_tracks_latest_external_application_across_app_activation() {
        let state = ShortcutGlobalState::new();
        let first_external = ForegroundWindowInfo {
            window_title: Some("First editor".to_string()),
            process_name: Some("example.first".to_string()),
            window_handle: Some("bundle:example.first".to_string()),
            focus_handle: None,
            window_id: None,
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("bundle:com.press-insert.desktop".to_string()),
            focus_handle: None,
            window_id: None,
        };
        let second_external = ForegroundWindowInfo {
            window_title: Some("Second editor".to_string()),
            process_name: Some("example.second".to_string()),
            window_handle: Some("bundle:example.second".to_string()),
            focus_handle: None,
            window_id: None,
        };

        update_target_application_from_observed(&state, first_external, "[test]")
            .expect("first external activation should be recorded");
        update_target_application_from_observed(&state, app_window, "[test]")
            .expect("app activation should preserve the external target");
        update_target_application_from_observed(&state, second_external.clone(), "[test]")
            .expect("later external activation should replace the target");

        assert_eq!(
            state
                .target_application_snapshot()
                .and_then(|target| target.window_handle),
            second_external.window_handle
        );
    }

    #[test]
    fn update_preserves_valid_target_when_observation_has_no_native_handle() {
        let state = ShortcutGlobalState::new();
        let external = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("example.editor".to_string()),
            window_handle: Some("bundle:example.editor".to_string()),
            focus_handle: None,
            window_id: None,
        };
        let incomplete = ForegroundWindowInfo {
            window_title: Some("Transient foreground".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
            window_id: None,
        };

        update_target_application_from_observed(&state, external.clone(), "[test]")
            .expect("valid target should be recorded");
        update_target_application_from_observed(&state, incomplete, "[test]")
            .expect("incomplete observation should be handled");

        assert_eq!(
            state
                .target_application_snapshot()
                .and_then(|target| target.window_handle),
            external.window_handle
        );
    }

    #[test]
    fn update_does_not_redirect_active_direct_insert_target() {
        let state = ShortcutGlobalState::new();
        let trigger_target = ForegroundWindowInfo {
            window_title: Some("Trigger editor".to_string()),
            process_name: Some("example.trigger".to_string()),
            window_handle: Some("bundle:example.trigger".to_string()),
            focus_handle: None,
            window_id: None,
        };
        let later_external = ForegroundWindowInfo {
            window_title: Some("Later editor".to_string()),
            process_name: Some("example.later".to_string()),
            window_handle: Some("bundle:example.later".to_string()),
            focus_handle: None,
            window_id: None,
        };
        state.set_target_application(Some(trigger_target.clone()));
        begin_insert_session_atomic(&state, InsertSessionOwner::DirectInsert, None)
            .expect("Direct Insert session should begin");

        update_target_application_from_observed(&state, later_external.clone(), "[test]")
            .expect("foreground update should be handled");
        assert_eq!(
            state
                .target_application_snapshot()
                .and_then(|target| target.window_handle),
            trigger_target.window_handle,
            "active Direct Insert must keep its trigger-time target"
        );

        clear_insert_session(&state, InsertSessionOwner::DirectInsert)
            .expect("Direct Insert session should clear");
        update_target_application_from_observed(&state, later_external.clone(), "[test]")
            .expect("later external target should be recorded after Direct Insert");
        assert_eq!(
            state
                .target_application_snapshot()
                .and_then(|target| target.window_handle),
            later_external.window_handle
        );
    }

    #[test]
    fn validate_insert_target_rejects_missing_weak_and_app_owned_targets() {
        let weak = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("editor".to_string()),
            window_handle: None,
            focus_handle: Some("focus-only-handle".to_string()),
            window_id: None,
        };
        let app_owned = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("bundle:com.press-insert.desktop".to_string()),
            focus_handle: None,
            window_id: None,
        };

        assert_eq!(
            validate_insert_target(None).unwrap_err(),
            TARGET_APPLICATION_UNAVAILABLE_MESSAGE
        );
        assert_eq!(
            validate_insert_target(Some(&weak)).unwrap_err(),
            TARGET_APPLICATION_UNAVAILABLE_MESSAGE
        );
        assert_eq!(
            validate_insert_target(Some(&app_owned)).unwrap_err(),
            TARGET_APPLICATION_UNAVAILABLE_MESSAGE
        );
    }

    #[test]
    fn validate_insert_target_accepts_external_native_handle() {
        let external = ForegroundWindowInfo {
            window_title: Some("Editor".to_string()),
            process_name: Some("example.editor".to_string()),
            window_handle: Some("bundle:example.editor".to_string()),
            focus_handle: None,
            window_id: None,
        };

        assert_eq!(
            validate_insert_target(Some(&external))
                .expect("strong external target should be accepted")
                .window_handle,
            external.window_handle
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
