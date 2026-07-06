//! Shortcut subsystem: handles the end-to-end insert flow triggered by the global
//! Insert key shortcut (or Ctrl+Alt+I fallback).
//!
//! # Architecture
//!
//! * [`clipboard_ops`] — low-level clipboard read/write and readiness polling.
//! * [`commands`] — Tauri command handlers that register shortcuts and orchestrate
//!   the copy-and-paste workflow.
//! * [`foreground`] — platform-specific foreground-window tracking and focus
//!   restoration (Win32 HWND / macOS AXObserver).
//! * [`insert_flow`] — sequence planner (batching text, skipping unavailable media)
//!   and the top-level [`execute_insert_sequence`] orchestrator.
//! * [`paste`] — platform-specific keystroke simulation (Ctrl+V / Ctrl+Shift+V /
//!   Alt+Tab).
//! * [`types`] — shared enums, structs, constants, and helper functions used
//!   across the subsystem.

pub(crate) mod clipboard_ops;
mod commands;
mod focus_restore;
pub(crate) mod foreground;
pub(crate) mod insert_flow;
mod insert_step;
pub(crate) mod paste;
pub(crate) mod types;

pub use clipboard_ops::ClipboardMonitoringPauseGuard;
pub use commands::*;
pub use foreground::{get_foreground_window_info_internal, restore_focus_to_insert_target_window};
pub use insert_flow::execute_insert_sequence;
pub use types::{
    get_insert_flow_thresholds, CopyPasteResult, FocusAnchorContext, FocusAnchorRect,
    InsertFlowThresholds, InsertPart, InsertPartInput, PasteHotkeyMode, COMBO_AOT_HIDE_WAIT_MS,
    COMBO_FOCUS_STABILIZE_WAIT_MS, COMBO_TRANSITION_WAIT_MS, IMAGE_CLIPBOARD_POLL_INTERVAL_MS,
    IMAGE_CLIPBOARD_READY_TIMEOUT_MS, IMAGE_FOCUS_CONFIRM_TIMEOUT_MS, IMAGE_FOCUS_POLL_INTERVAL_MS,
    IMAGE_FOCUS_STABILITY_TIMEOUT_MS, IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS,
    IMAGE_POST_PASTE_RESTORE_DELAY_MS, INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
    TEXT_CLIPBOARD_POLL_INTERVAL_MS, TEXT_CLIPBOARD_READY_TIMEOUT_MS,
    TEXT_FOCUS_CONFIRM_TIMEOUT_MS, TEXT_FOCUS_POLL_INTERVAL_MS, TEXT_FOCUS_STABILITY_TIMEOUT_MS,
    TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS, TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

pub fn init_shortcut_state() -> crate::insert_session::ShortcutGlobalState {
    crate::insert_session::ShortcutGlobalState::new()
}

#[cfg(test)]
mod tests;
