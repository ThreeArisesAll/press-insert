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
pub(crate) mod foreground;
pub(crate) mod insert_flow;
mod insert_step;
pub(crate) mod paste;
pub mod types;

pub use clipboard_ops::ClipboardMonitoringPauseGuard;
pub use commands::*;
pub use foreground::{get_foreground_window_info_internal, restore_focus_to_target_application};
pub use insert_flow::execute_insert_sequence;

#[cfg(test)]
mod tests;
