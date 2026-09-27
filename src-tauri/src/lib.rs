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
//
// Visibility policy:
//   `pub mod`  — modules referenced by the binary (main.rs) or integration tests (tests/).
//                These form the crate's public API surface.
//   `pub(crate) mod` — internal implementation modules only used within pi_lib.
//                Keeping them crate-private prevents accidental external coupling
//                and makes refactoring safer.
//
// When a `pub(crate)` module exports a type that appears in a `pub` function
// signature, either re-export the type from a public module or narrow the
// function to `pub(crate)` — do not widen the module back to `pub` without
// a concrete external caller (AGENTS.md zero-caller ban).

// ── Public modules (referenced by main.rs or tests/) ──

pub mod ai_config;
pub mod ai_engine;
pub mod cli;
pub mod clipboard;
pub mod commands;
pub mod constants;
pub mod coordinator;
pub mod data_exchange;
pub mod database;
pub mod error;
pub mod events;
pub mod insert_coordinator;
pub mod insert_session;
pub mod insert_types;
pub mod license;
pub mod media_protocol;
pub mod observability;
pub mod performance;
pub mod permissions;
pub mod pi_trigger;
pub mod screenshot;
pub mod services;
pub mod shortcut;
pub mod storekit;
pub mod template;
pub mod trackpad_gesture;
pub mod tray;
pub mod window;

// ── Internal modules (crate-private) ──

pub(crate) mod asr;
pub(crate) mod asr_provider;
pub(crate) mod audio_mute;
pub(crate) mod combo_hotkey;
pub(crate) mod coordinator_state;
pub(crate) mod correction;
pub(crate) mod file_utils;
pub(crate) mod global_hotkey_runtime;
pub(crate) mod hotkey;
pub(crate) mod insertion;
pub(crate) mod llm_gemini;
pub(crate) mod llm_provider;
pub(crate) mod machine_id;
#[cfg(target_os = "macos")]
pub(crate) mod macos_cg;
pub(crate) mod net;
pub(crate) mod persistence;
pub(crate) mod polish;
pub(crate) mod provider_endpoint;
pub(crate) mod provider_models;
pub(crate) mod provider_presets;
pub(crate) mod recorder;
pub(crate) mod secure_storage;
pub(crate) mod selection;
pub(crate) mod shortcut_binding;
pub(crate) mod types;
pub(crate) mod unicode_keystroke;
pub(crate) mod video_codec;
pub(crate) mod video_thumb;
#[cfg(target_os = "windows")]
pub(crate) mod win_com;
// `windows_ime_profile` is cross-platform: only `get_windows_ime_status()` and its
// non-Windows fallback need to compile everywhere. All other types (profile snapshots,
// error types, `WindowsImeProfileManager`) are Windows-only and are cfg-gated.
// `windows_ime_session` is also Windows-only (its sole consumer is the coordinator,
// which gates imports with `#[cfg(target_os = "windows")]`).
#[cfg(windows)]
pub(crate) mod windows_ime_ipc;
pub(crate) mod windows_ime_profile;
#[cfg(windows)]
pub(crate) mod windows_ime_protocol;
#[cfg(windows)]
pub(crate) mod windows_ime_session;
