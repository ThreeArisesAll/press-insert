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
use crate::shortcut::types::PasteHotkeyMode;
use crate::shortcut::types::APP_WINDOW_TITLE_SUBSTR;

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
    let observed_is_app = is_foreground_window_owned_by_app(&observed);
    let observed_has_restorable_target = observed
        .window_handle
        .as_deref()
        .map(str::trim)
        .map(|handle| !handle.is_empty())
        .unwrap_or(false);
    let target = state
        .update_target_application(observed, !observed_is_app && observed_has_restorable_target);
    tracing::debug!(
        context = log_prefix,
        title = ?target.window_title,
        handle = ?target.window_handle,
        observed_is_app,
        observed_has_restorable_target,
        "Processed foreground target observation"
    );
    Ok(target)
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

/// Frozen destination facts shared by template rendering and every paste part.
#[derive(Debug)]
pub(crate) struct InsertTarget {
    application: ForegroundWindowInfo,
    terminal: bool,
}

impl InsertTarget {
    pub(crate) fn resolve(captured: Option<&ForegroundWindowInfo>) -> Result<Self, String> {
        Self::resolve_with(captured, classify_terminal_target)
    }

    pub(super) fn resolve_with(
        captured: Option<&ForegroundWindowInfo>,
        classify: impl FnOnce(&str) -> Result<bool, String>,
    ) -> Result<Self, String> {
        let application = validate_insert_target(captured)?;
        let handle = application
            .window_handle
            .as_deref()
            .map(str::trim)
            .filter(|handle| !handle.is_empty())
            .ok_or_else(|| TARGET_APPLICATION_UNAVAILABLE_MESSAGE.to_string())?;
        let terminal = classify(handle)?;
        Ok(Self {
            application: application.clone(),
            terminal,
        })
    }

    pub(crate) fn application(&self) -> &ForegroundWindowInfo {
        &self.application
    }

    pub(crate) fn is_terminal(&self) -> bool {
        self.terminal
    }

    pub(crate) fn paste_hotkey_mode(&self) -> PasteHotkeyMode {
        if self.terminal {
            PasteHotkeyMode::CtrlShiftV
        } else {
            PasteHotkeyMode::Standard
        }
    }

    /// Whether the frozen destination currently owns keyboard focus.
    pub(crate) fn has_focus(&self) -> bool {
        #[cfg(any(windows, target_os = "macos"))]
        {
            has_target_application_focus(&self.application)
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _ = &self.application;
            true
        }
    }

    /// Whether `current` is the same frozen destination (identity match).
    ///
    /// Used by [`Self::require_focus_for_write`] together with [`Self::has_focus`]
    /// so write gates keep both the platform focus probe and frozen identity.
    pub(crate) fn matches_foreground(&self, current: &ForegroundWindowInfo) -> bool {
        crate::insert_session::foreground_matches_target_application(&self.application, current)
    }

    /// Restore keyboard focus to the frozen destination.
    pub(crate) fn ensure_focus(&self, log_prefix: &str) -> Result<(), String> {
        ensure_focus_on_target_application(&self.application, log_prefix)
    }

    /// Refuse native write when focus is not on the frozen destination.
    ///
    /// Desktop focus activation is asynchronous (especially on macOS). Polls
    /// with the same per-part restore budget used by insert_flow before aborting,
    /// so a restore that has not yet settled is not treated as drift.
    pub(crate) fn require_focus_for_write(&self) -> Result<(), String> {
        #[cfg(any(windows, target_os = "macos"))]
        {
            use crate::shortcut::types::{
                PER_PART_FOCUS_RESTORE_POLL_MS, PER_PART_FOCUS_RESTORE_TIMEOUT_MS,
            };
            use std::time::{Duration, Instant};

            if self.write_focus_ready() {
                return Ok(());
            }

            let timeout = Duration::from_millis(PER_PART_FOCUS_RESTORE_TIMEOUT_MS);
            let poll = Duration::from_millis(PER_PART_FOCUS_RESTORE_POLL_MS.max(10));
            let started = Instant::now();
            while started.elapsed() < timeout {
                let remaining = timeout.saturating_sub(started.elapsed());
                if remaining.is_zero() {
                    break;
                }
                std::thread::sleep(std::cmp::min(poll, remaining));
                if self.write_focus_ready() {
                    return Ok(());
                }
            }

            Err("Focus changed before paste; insert was cancelled".to_string())
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _ = self;
            Ok(())
        }
    }

    /// Platform focus probe plus frozen identity against the live foreground.
    #[cfg(any(windows, target_os = "macos"))]
    fn write_focus_ready(&self) -> bool {
        let current = get_foreground_window_info_internal();
        self.has_focus() && self.matches_foreground(&current)
    }
}

fn classify_terminal_target(window_handle: &str) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        macos::is_terminal_target(window_handle, TERMINAL_BUNDLE_IDS)
    }
    #[cfg(windows)]
    {
        windows::is_terminal_target(window_handle, TERMINAL_EXE_NAMES)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = window_handle;
        Err("This platform is unsupported by PressInsert.".to_string())
    }
}

// ---------------------------------------------------------------------------
// Tests (shared across all platforms; platform-specific tests live in the
// respective submodules)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};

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
        };
        state.set_target_application(Some(window));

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
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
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
        };
        let app_window = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("bundle:com.press-insert.desktop".to_string()),
            focus_handle: None,
        };
        let second_external = ForegroundWindowInfo {
            window_title: Some("Second editor".to_string()),
            process_name: Some("example.second".to_string()),
            window_handle: Some("bundle:example.second".to_string()),
            focus_handle: None,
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
        };
        let incomplete = ForegroundWindowInfo {
            window_title: Some("Transient foreground".to_string()),
            process_name: None,
            window_handle: None,
            focus_handle: None,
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
        };
        let later_external = ForegroundWindowInfo {
            window_title: Some("Later editor".to_string()),
            process_name: Some("example.later".to_string()),
            window_handle: Some("bundle:example.later".to_string()),
            focus_handle: None,
        };
        state.set_target_application(Some(trigger_target.clone()));
        let direct = InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert)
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

        drop(direct);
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
        };
        let app_owned = ForegroundWindowInfo {
            window_title: Some("PressInsert".to_string()),
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("bundle:com.press-insert.desktop".to_string()),
            focus_handle: None,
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
        };

        assert_eq!(
            validate_insert_target(Some(&external))
                .expect("strong external target should be accepted")
                .window_handle,
            external.window_handle
        );
    }

    // -------------------------------------------------------------------
    // InsertTarget
    // -------------------------------------------------------------------

    fn captured_target(handle: Option<&str>) -> ForegroundWindowInfo {
        ForegroundWindowInfo {
            window_title: Some("External target".to_string()),
            process_name: Some("PID: 99999999".to_string()),
            window_handle: handle.map(str::to_string),
            focus_handle: Some("captured-focus".to_string()),
        }
    }

    #[test]
    fn insert_target_freezes_destination_and_classification() {
        let mut captured = captured_target(Some("captured-terminal"));
        let resolved = InsertTarget::resolve_with(Some(&captured), |handle| {
            assert_eq!(handle, "captured-terminal");
            Ok(true)
        })
        .unwrap();
        captured.window_handle = Some("later-editor".to_string());

        assert_eq!(
            resolved.application().window_handle.as_deref(),
            Some("captured-terminal")
        );
        assert_eq!(
            resolved.application().focus_handle.as_deref(),
            Some("captured-focus")
        );
        assert!(resolved.is_terminal());
        assert_eq!(resolved.paste_hotkey_mode(), PasteHotkeyMode::CtrlShiftV);
    }

    #[test]
    fn insert_target_preserves_non_terminal_rendering_and_paste_mode() {
        let captured = captured_target(Some("captured-editor"));
        let resolved = InsertTarget::resolve_with(Some(&captured), |_| Ok(false)).unwrap();
        assert!(!resolved.is_terminal());
        assert_eq!(resolved.paste_hotkey_mode(), PasteHotkeyMode::Standard);
        let values =
            std::collections::HashMap::from([("value".to_string(), "a\nb\tc".to_string())]);
        assert_eq!(
            crate::template::sanitize_template_values(&values, resolved.is_terminal())["value"],
            "a\nb\tc"
        );
    }

    #[test]
    fn insert_target_matches_foreground_uses_frozen_identity() {
        let captured = captured_target(Some("captured-editor"));
        let resolved = InsertTarget::resolve_with(Some(&captured), |_| Ok(false)).unwrap();
        let matching = ForegroundWindowInfo {
            window_title: Some("same app different title".to_string()),
            process_name: Some("PID: 1".to_string()),
            window_handle: Some("captured-editor".to_string()),
            focus_handle: Some("captured-focus".to_string()),
        };
        let drifted = ForegroundWindowInfo {
            window_title: Some("other".to_string()),
            process_name: Some("PID: 2".to_string()),
            window_handle: Some("other-window".to_string()),
            focus_handle: Some("other-focus".to_string()),
        };
        assert!(resolved.matches_foreground(&matching));
        assert!(!resolved.matches_foreground(&drifted));
    }

    #[test]
    fn insert_target_rejects_missing_handle_and_app_owned_target_before_classification() {
        let missing = captured_target(None);
        let blank = captured_target(Some(" "));
        let mut own = captured_target(Some("own-window"));
        own.process_name = Some(format!("PID: {}", std::process::id()));

        for captured in [None, Some(&missing), Some(&blank), Some(&own)] {
            assert!(InsertTarget::resolve_with(captured, |_| {
                panic!("Unavailable destination must not reach native classification")
            })
            .is_err());
        }
    }

    #[test]
    fn insert_target_classification_failure_does_not_become_non_terminal() {
        let captured = captured_target(Some("captured-terminal"));
        let error = InsertTarget::resolve_with(Some(&captured), |_| {
            Err("Target executable is unavailable".to_string())
        })
        .unwrap_err();
        assert_eq!(error, "Target executable is unavailable");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn insert_target_resolves_captured_bundle_without_foreground_sampling() {
        for (handle, terminal) in [
            ("bundle:com.apple.Terminal", true),
            ("bundle:com.googlecode.iterm2", true),
            ("bundle:com.apple.Safari", false),
        ] {
            let captured = captured_target(Some(handle));
            assert_eq!(
                InsertTarget::resolve(Some(&captured))
                    .unwrap()
                    .is_terminal(),
                terminal
            );
        }
    }
}
