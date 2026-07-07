//! Diagnostic type and builder for insert capability introspection.
//!
//! This module is only compiled during testing.

use serde::{Deserialize, Serialize};

use super::core::PasteHotkeyMode;
use crate::insert_types::DirectInsertListenerStatus;

#[cfg(test)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InsertCapabilityDiagnostics {
    pub platform: String,
    pub runtime_context: String,
    pub confirmation_scope: String,
    pub window_confirmation_available: bool,
    pub direct_insert_listener_ready: bool,
    pub direct_insert_listener_mode: String,
    pub paste_hotkey_mode: String,
    pub paste_hotkey_label: String,
    pub summary: String,
    pub details: Vec<String>,
}

/// Build a structured diagnostics report of the current insert capability setup.
///
/// This is used by tests to verify and display the insertion configuration
/// (platform, focus-confirmation scope, Direct Insert listener status, etc.).
#[cfg(test)]
pub(crate) fn build_insert_capability_diagnostics(
    platform: &str,
    runtime_context: &str,
    confirmation_scope: &str,
    window_confirmation_available: bool,
    direct_insert_listener: DirectInsertListenerStatus,
    paste_hotkey_mode: PasteHotkeyMode,
) -> InsertCapabilityDiagnostics {
    let summary = match (platform, confirmation_scope) {
        ("windows", "window") => {
            "Windows currently uses native window handles for window-level focus confirmation."
        }
        ("macos", "window") => {
            "macOS currently confirms both the frontmost application and the focused window title."
        }
        ("macos", "application") => {
            "macOS currently confirms the frontmost application, but not a focused window title."
        }
        ("unsupported", "limited") => {
            "This platform is unsupported and is running in a limited insertion-confirmation mode."
        }
        _ => "This platform is currently using a limited insertion-confirmation path.",
    }
    .to_string();

    let mut details = Vec::new();
    match (platform, confirmation_scope) {
        ("macos", "window") => {
            details.push(
                "Accessibility-backed window title enrichment is available, so Direct Insert can distinguish the target window more precisely.".to_string(),
            );
        }
        ("macos", "application") => {
            details.push(
                "Grant macOS Accessibility if you want focused-window title confirmation instead of application-level confirmation.".to_string(),
            );
        }
        ("unsupported", "limited") => {
            details.push(
                "This platform is outside the supported Windows/macOS surface, so insertion confirmation is intentionally limited.".to_string(),
            );
        }
        _ => {}
    }

    if direct_insert_listener.ready {
        details.push(format!(
            "Direct Insert trigger listener is active in `{}` mode.",
            direct_insert_listener.mode
        ));
    } else {
        details.push(
            "Direct Insert trigger listener is not ready. If *-/--/=- does not fire globally, review platform permissions and restart the app."
                .to_string(),
        );
    }

    if let Some(detail) = direct_insert_listener.detail {
        details.push(detail);
    }

    details.push(format!(
        "Paste shortcut is currently set to `{}`.",
        paste_hotkey_mode.setting_label()
    ));

    #[cfg(target_os = "macos")]
    if paste_hotkey_mode == PasteHotkeyMode::CtrlShiftV {
        details.push(
            "The Ctrl+Shift+V compatibility shortcut maps to Cmd+Shift+Option+V (Paste and Match Style) on macOS.".to_string(),
        );
    }

    InsertCapabilityDiagnostics {
        platform: platform.to_string(),
        runtime_context: runtime_context.to_string(),
        confirmation_scope: confirmation_scope.to_string(),
        window_confirmation_available,
        direct_insert_listener_ready: direct_insert_listener.ready,
        direct_insert_listener_mode: direct_insert_listener.mode,
        paste_hotkey_mode: match paste_hotkey_mode {
            PasteHotkeyMode::Standard => "ctrl-v",
            PasteHotkeyMode::CtrlShiftV => "ctrl-shift-v",
        }
        .to_string(),
        paste_hotkey_label: paste_hotkey_mode.effective_paste_label().to_string(),
        summary,
        details,
    }
}
