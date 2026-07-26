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
mod commands;
pub(crate) mod foreground;
pub(crate) mod insert_flow;
mod insert_step;
pub(crate) mod paste;
pub mod types;

pub use clipboard_ops::ClipboardMonitoringPauseGuard;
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
