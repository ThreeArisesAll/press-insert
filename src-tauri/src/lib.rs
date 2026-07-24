//! PressInsert – shared library crate
//!
//! This module declares all public sub-modules and re-exports them so that
//! integration tests (under `tests/`) and the binary (`main.rs`) can reference
//! them as `pi_lib::shortcut`, `pi_lib::window`, etc.

// ── ErrorContext helper trait ──

/// Extension trait for [`Result`] that adds an ergonomic `.context()` method
/// for attaching descriptive error messages.
///
/// Replaces the common pattern:
/// ```ignore
/// .map_err(|e| format!("Failed to do X: {}", e))
/// ```
/// with:
/// ```ignore
/// .context("Failed to do X")
/// ```
///
/// For messages requiring dynamic values, combine with `format!`:
/// ```ignore
/// .context(format!("Failed to process '{}'", name))
/// ```
pub(crate) trait ErrorContext<T> {
    /// Wraps the error with a descriptive context message.
    fn context(self, message: impl std::fmt::Display) -> Result<T, String>;
}

impl<T, E: std::fmt::Display> ErrorContext<T> for Result<T, E> {
    fn context(self, message: impl std::fmt::Display) -> Result<T, String> {
        self.map_err(|e| format!("{}: {}", message, e))
    }
}

// ── Module declarations ──

pub mod ai_config;
pub mod ai_engine;
pub mod clipboard;
pub mod constants;
pub mod data_exchange;
pub mod database;
pub mod error;
pub mod events;
pub mod file_utils;
pub mod insert_coordinator;
pub mod insert_session;
pub mod insert_types;
pub mod license;
pub mod machine_id;
pub mod media_protocol;
pub mod observability;
pub mod performance;
pub mod pi_trigger;
pub mod screenshot;
pub mod secure_storage;
pub mod services;
pub mod shortcut;
pub mod storekit;
pub mod template;
pub mod trackpad_gesture;
pub mod tray;
pub mod video_codec;
pub mod video_thumb;
pub mod window;

// ── PressInsert Modules ──
pub mod asr;
pub mod audio_mute;
pub mod cli;
pub mod combo_hotkey;
pub mod commands;
pub mod coordinator;
pub mod coordinator_state;
pub mod correction;
pub mod global_hotkey_runtime;
pub mod hotkey;
pub mod insertion;
pub mod llm_gemini;
#[cfg(target_os = "macos")]
pub mod macos_cg;
pub mod net;
pub mod permissions;
pub mod persistence;
pub mod polish;
pub mod recorder;
pub mod selection;
pub mod shortcut_binding;
pub mod types;
pub mod unicode_keystroke;
#[cfg(target_os = "windows")]
pub mod win_com;
pub mod windows_ime_ipc;
pub mod windows_ime_profile;
pub mod windows_ime_protocol;
pub mod windows_ime_session;
