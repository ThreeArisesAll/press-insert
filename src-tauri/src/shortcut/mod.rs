//! Shortcut subsystem: handles the end-to-end insert flow triggered by the global
//! Insert key shortcut (or Ctrl+Alt+I fallback).
//!
//! # Architecture
//!
//! * [`clipboard_ops`] — low-level clipboard read/write and readiness polling.
//! * [`commands`] — Tauri command handlers that register shortcuts and orchestrate
//!   the copy-and-paste workflow.
//! * [`foreground`] — platform-specific foreground-window tracking and focus
//!   restoration (Win32 events / macOS workspace notifications).
//! * [`insert_flow`] — sequence planner (batching text, skipping unavailable media)
//!   and the top-level [`execute_insert_sequence`] orchestrator.
//! * [`paste`] — platform-specific keystroke simulation (Ctrl+V / Ctrl+Shift+V /
//!   Alt+Tab).
//! * [`types`] — shared enums, structs, constants, and helper functions used
//!   across the subsystem.

pub(crate) mod clipboard_ops;
pub(crate) mod clipboard_snapshot;
mod commands;
pub(crate) mod foreground;
pub(crate) mod insert_flow;
mod insert_step;
pub(crate) mod paste;
pub mod types;

pub use clipboard_ops::{emit_clipboard_restore_failed_event, ClipboardMonitoringPauseGuard};
pub use commands::*;
pub use foreground::{get_foreground_window_info_internal, restore_focus_to_target_application};
pub use insert_flow::execute_insert_sequence;

/// Start native foreground-application tracking.
///
/// The tracker records the most recently activated external application while
/// deliberately ignoring PressInsert itself. This gives main-window actions
/// (middle click, context-menu Insert, Enter, and Rapid expressions) a target
/// even though PressInsert is already foreground when their handlers run.
#[cfg(any(windows, target_os = "macos"))]
pub fn init_target_application_tracker(app_handle: &tauri::AppHandle) {
    if let Err(error) = foreground::start_target_application_tracker(app_handle) {
        tracing::error!(
            error = %error,
            "Failed to start target application foreground tracker"
        );
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn init_target_application_tracker(_app_handle: &tauri::AppHandle) {}

#[cfg(any(windows, target_os = "macos"))]
pub fn shutdown_target_application_tracker() {
    foreground::stop_target_application_tracker();
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn shutdown_target_application_tracker() {}

#[cfg(any(windows, target_os = "macos"))]
fn read_desktop_e2e_target_override() -> Option<String> {
    if std::env::var("PRESSINSERT_DESKTOP_E2E").ok().as_deref() != Some("1") {
        return None;
    }
    let path = std::env::var("PRESSINSERT_E2E_TARGET_STATE_FILE").ok()?;
    std::fs::read_to_string(path)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// Refresh the isolated E2E paste target immediately before a main-window
/// insertion. Production runs never set the required E2E environment.
#[doc(hidden)]
#[cfg(target_os = "macos")]
pub fn refresh_desktop_e2e_target(state: &crate::insert_session::ShortcutGlobalState) {
    let Some((process_id, bundle_identifier)) =
        read_desktop_e2e_target_override().and_then(|value| {
            let (process_id, bundle_identifier) = value.split_once('|')?;
            let process_id = process_id
                .parse::<i32>()
                .ok()
                .filter(|process_id| *process_id > 0)?;
            bundle_identifier
                .chars()
                .all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '.' | '-')
                })
                .then(|| (process_id, bundle_identifier.to_string()))
        })
    else {
        return;
    };
    state.set_target_application(Some(crate::insert_session::ForegroundWindowInfo {
        window_title: Some("PressInsert E2E Insertion Target".to_string()),
        process_name: Some(format!("PID: {process_id}")),
        window_handle: Some(format!("bundle:{bundle_identifier}")),
        focus_handle: None,
    }));
}

/// Refresh the isolated E2E paste target immediately before a main-window
/// insertion. Production runs never set the required E2E environment.
#[doc(hidden)]
#[cfg(windows)]
pub fn refresh_desktop_e2e_target(state: &crate::insert_session::ShortcutGlobalState) {
    let Some(window_handle) = read_desktop_e2e_target_override()
        .and_then(|value| value.parse::<isize>().ok())
        .filter(|window_handle| *window_handle != 0)
    else {
        return;
    };
    let target = foreground::get_window_info_for_hwnd(windows::Win32::Foundation::HWND(
        window_handle as *mut core::ffi::c_void,
    ));
    state.set_target_application(Some(target));
}

#[doc(hidden)]
#[cfg(not(any(windows, target_os = "macos")))]
pub fn refresh_desktop_e2e_target(_state: &crate::insert_session::ShortcutGlobalState) {}

/// Seed the isolated desktop E2E process with its dedicated native paste
/// target. Production startup never calls this without explicit E2E mode.
#[doc(hidden)]
#[cfg(target_os = "macos")]
pub fn configure_desktop_e2e_target<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;

    let Some(process_id) = std::env::var("PRESSINSERT_E2E_TARGET_PID")
        .ok()
        .and_then(|value| value.parse::<i32>().ok())
        .filter(|process_id| *process_id > 0)
    else {
        return;
    };

    app.state::<crate::insert_session::ShortcutGlobalState>()
        .set_target_application(Some(crate::insert_session::ForegroundWindowInfo {
            window_title: Some("PressInsert E2E Insertion Target".to_string()),
            process_name: Some(format!("PID: {process_id}")),
            window_handle: Some(format!("pid:{process_id}")),
            focus_handle: None,
        }));
}

/// Seed the isolated desktop E2E process with its dedicated native paste
/// target. Production startup never calls this without explicit E2E mode.
#[doc(hidden)]
#[cfg(windows)]
pub fn configure_desktop_e2e_target<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;

    let Some(window_handle) = std::env::var("PRESSINSERT_E2E_TARGET_WINDOW_HANDLE")
        .ok()
        .and_then(|value| value.parse::<isize>().ok())
        .filter(|window_handle| *window_handle != 0)
    else {
        return;
    };

    let target = foreground::get_window_info_for_hwnd(windows::Win32::Foundation::HWND(
        window_handle as *mut core::ffi::c_void,
    ));
    app.state::<crate::insert_session::ShortcutGlobalState>()
        .set_target_application(Some(target));
}

#[doc(hidden)]
#[cfg(not(any(windows, target_os = "macos")))]
pub fn configure_desktop_e2e_target<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) {}

/// Capture the current foreground window into `target_application`.
///
/// Public entry point for window-show paths that bypass `show_insert_window`
/// (tray icon click, single-instance reopen, `show_main_window` command).
/// Must be called BEFORE the PressInsert window is brought to the foreground,
/// otherwise the observed foreground will be the app itself.
#[cfg(any(windows, target_os = "macos"))]
pub fn capture_target_application(
    state: &crate::insert_session::ShortcutGlobalState,
    log_prefix: &str,
) {
    let observed = foreground::get_foreground_window_info_internal();
    let _ = foreground::update_target_application_from_observed(state, observed, log_prefix);
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn capture_target_application(
    _state: &crate::insert_session::ShortcutGlobalState,
    _log_prefix: &str,
) {
}

#[cfg(test)]
mod tests;
