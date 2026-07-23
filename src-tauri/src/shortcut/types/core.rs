//! Pure type definitions, constants, and associated pure functions for the
//! shortcut (insert) subsystem.
//!
//! # Responsibilities
//!
//! * Enum and struct definitions (`InsertPart`, `PasteHotkeyMode`, …)
//! * Serialize/Deserialize derives
//! * Timeout / interval constants
//! * Pure helper functions that only operate on their arguments (no I/O).

use crate::window::WindowBehaviorMode;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

pub(crate) const APP_WINDOW_TITLE_SUBSTR: &str = "pressinsert";

pub const FILE_CLIPBOARD_READY_TIMEOUT_MS: u64 = 420;
pub const FILE_CLIPBOARD_POLL_INTERVAL_MS: u64 = 40;
pub const FILE_FOCUS_CONFIRM_TIMEOUT_MS: u64 = 1250;
pub const FILE_FOCUS_POLL_INTERVAL_MS: u64 = 60;
pub const FILE_FOCUS_UNCONFIRMABLE_WAIT_MS: u64 = 320;
pub const FILE_FOCUS_STABILITY_TIMEOUT_MS: u64 = 260;
pub const FILE_POST_PASTE_RESTORE_DELAY_MS: u64 = 120;

pub const TEXT_CLIPBOARD_READY_TIMEOUT_MS: u64 = 120;
pub const TEXT_CLIPBOARD_POLL_INTERVAL_MS: u64 = 20;
pub const TEXT_FOCUS_CONFIRM_TIMEOUT_MS: u64 = 520;
pub const TEXT_FOCUS_POLL_INTERVAL_MS: u64 = 35;
pub const TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS: u64 = 110;
pub const TEXT_FOCUS_STABILITY_TIMEOUT_MS: u64 = 0;
pub const TEXT_POST_PASTE_RESTORE_DELAY_MS: u64 = 60;

pub const INTER_PART_FILE_DELAY_MS: u64 = 140;
pub const INTER_PART_TEXT_DELAY_MS: u64 = 80;

pub const MULTI_TOKEN_AOT_HIDE_WAIT_MS: u64 = 150;
pub const MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS: u64 = 100;
pub const MULTI_TOKEN_TRANSITION_WAIT_MS: u64 = 100;

/// Per-part focus restoration timeout and poll interval.
///
/// When a per-part focus check in [`paste_sequence_part`] detects that focus
/// has drifted away from the target application, `ensure_focus_on_target_application`
/// is called to restore it. On macOS, `activateWithOptions:` is asynchronous —
/// the activation may take 100-200ms to complete. The previous fixed 50ms wait
/// was too short, causing false-positive aborts on multi-part inserts.
///
/// These constants define a bounded polling loop that gives the platform's
/// activation mechanism enough time to take effect without introducing
/// noticeable latency between paste steps.
pub const PER_PART_FOCUS_RESTORE_TIMEOUT_MS: u64 = 300;
pub const PER_PART_FOCUS_RESTORE_POLL_MS: u64 = 25;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusAnchorRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FocusAnchorContext {
    pub anchor: FocusAnchorRect,
    pub monitor_work_area: FocusAnchorRect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CopyPasteResult {
    pub success: bool,
    pub message: String,
    pub needs_manual_paste: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasteHotkeyMode {
    Standard,
    CtrlShiftV,
}

impl PasteHotkeyMode {
    #[cfg(test)]
    pub(crate) fn setting_label(self) -> &'static str {
        match self {
            Self::Standard => "Ctrl+V",
            Self::CtrlShiftV => "Ctrl+Shift+V",
        }
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn effective_paste_label(self) -> &'static str {
        match self {
            Self::Standard => "Cmd+V",
            Self::CtrlShiftV => "Cmd+Shift+Option+V",
        }
    }

    #[cfg(not(target_os = "macos"))]
    pub(crate) fn effective_paste_label(self) -> &'static str {
        match self {
            Self::Standard => "Ctrl+V",
            Self::CtrlShiftV => "Ctrl+Shift+V",
        }
    }
}

// Re-exported from the shared `insert_types` module.
pub use crate::insert_types::{InsertFlowKind, InsertPart, InsertPartInput};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ClipboardWriteMode {
    Text,
    FileList,
}

#[derive(Debug, Clone, Copy)]
pub struct InsertFlowThresholds {
    pub clipboard_ready_timeout_ms: u64,
    pub clipboard_poll_interval_ms: u64,
    pub focus_confirm_timeout_ms: u64,
    pub focus_poll_interval_ms: u64,
    pub focus_unconfirmable_wait_ms: u64,
    pub file_focus_stability_timeout_ms: u64,
    pub post_paste_restore_delay_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FocusRestorePlan {
    pub transition_wait_ms: u64,
    pub restore_focus_after_transition: bool,
    pub post_restore_wait_ms: u64,
    pub restore_focus_for_file_payload: bool,
}

#[derive(Clone, Copy)]
pub(crate) struct FocusPreparationOptions<'a> {
    pub unsupported_focus_log: Option<&'a str>,
    pub unconfirmed_focus_log: &'a str,
    pub stability_timeout_log: Option<&'a str>,
    pub focus_stage_name: Option<&'a str>,
}

// ---------------------------------------------------------------------------
// Pure helper functions
// ---------------------------------------------------------------------------

pub fn get_insert_flow_thresholds(is_file_content: bool) -> InsertFlowThresholds {
    if is_file_content {
        InsertFlowThresholds {
            clipboard_ready_timeout_ms: FILE_CLIPBOARD_READY_TIMEOUT_MS,
            clipboard_poll_interval_ms: FILE_CLIPBOARD_POLL_INTERVAL_MS,
            focus_confirm_timeout_ms: FILE_FOCUS_CONFIRM_TIMEOUT_MS,
            focus_poll_interval_ms: FILE_FOCUS_POLL_INTERVAL_MS,
            focus_unconfirmable_wait_ms: FILE_FOCUS_UNCONFIRMABLE_WAIT_MS,
            file_focus_stability_timeout_ms: FILE_FOCUS_STABILITY_TIMEOUT_MS,
            post_paste_restore_delay_ms: FILE_POST_PASTE_RESTORE_DELAY_MS,
        }
    } else {
        InsertFlowThresholds {
            clipboard_ready_timeout_ms: TEXT_CLIPBOARD_READY_TIMEOUT_MS,
            clipboard_poll_interval_ms: TEXT_CLIPBOARD_POLL_INTERVAL_MS,
            focus_confirm_timeout_ms: TEXT_FOCUS_CONFIRM_TIMEOUT_MS,
            focus_poll_interval_ms: TEXT_FOCUS_POLL_INTERVAL_MS,
            focus_unconfirmable_wait_ms: TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS,
            file_focus_stability_timeout_ms: TEXT_FOCUS_STABILITY_TIMEOUT_MS,
            post_paste_restore_delay_ms: TEXT_POST_PASTE_RESTORE_DELAY_MS,
        }
    }
}

/// Determine the focus-restore plan based on insert flow kind, window behavior
/// mode, and whether the payload includes a file.
///
/// - **Single Token insert**: no transition wait, no focus restore after transition,
///   but optionally restores focus for file payloads.
/// - **Multi Token + AlwaysOnTop**: waits after hiding, restores focus, waits for
///   stabilization, then optionally restores focus for file payloads.
/// - **Multi Token + other modes**: waits after transition without immediate focus
///   restore, optionally restores focus for file payloads.
pub(crate) fn build_focus_restore_plan(
    flow_kind: InsertFlowKind,
    behavior_mode: &WindowBehaviorMode,
    has_file_payload: bool,
) -> FocusRestorePlan {
    match flow_kind {
        InsertFlowKind::SingleToken => FocusRestorePlan {
            transition_wait_ms: 0,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
        InsertFlowKind::MultiToken if matches!(behavior_mode, WindowBehaviorMode::AlwaysOnTop) => {
            FocusRestorePlan {
                transition_wait_ms: MULTI_TOKEN_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: has_file_payload,
            }
        }
        InsertFlowKind::MultiToken => FocusRestorePlan {
            transition_wait_ms: MULTI_TOKEN_TRANSITION_WAIT_MS,
            restore_focus_after_transition: false,
            post_restore_wait_ms: 0,
            restore_focus_for_file_payload: has_file_payload,
        },
    }
}

pub(crate) fn is_file_path_unavailable_error(error: &str) -> bool {
    error.contains("path is empty")
        || error.contains("no file path")
        || error.contains("not found")
        || error.contains("Failed to resolve file path")
}

pub(crate) fn build_insert_success_result() -> CopyPasteResult {
    CopyPasteResult {
        success: true,
        message: "Content inserted successfully".to_string(),
        needs_manual_paste: false,
    }
}

pub(crate) fn build_manual_paste_result(message: String) -> CopyPasteResult {
    CopyPasteResult {
        success: false,
        message,
        needs_manual_paste: true,
    }
}

pub(crate) fn render_template_text(
    text: &str,
    template_values: &HashMap<String, String>,
) -> Result<String, String> {
    crate::template::render_text(text, template_values)
        .map_err(|error| format!("Template rendering failed: {}", error))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    // --- InsertPart ---

    #[test]
    fn is_file_returns_true_for_file_parts() {
        assert!(InsertPart::FilePath("/tmp/img.png".to_string()).is_file());
        assert!(InsertPart::FilePath("/tmp/clip.mp4".to_string()).is_file());
        assert!(InsertPart::FilePath("/tmp/audio.mp3".to_string()).is_file());
    }

    #[test]
    fn is_file_returns_false_for_text() {
        assert!(!InsertPart::Text("hello".to_string()).is_file());
    }

    // --- Result builders ---

    #[test]
    fn build_insert_success_result_fields() {
        let result = build_insert_success_result();
        assert!(result.success);
        assert!(!result.needs_manual_paste);
        assert!(!result.message.is_empty());
    }

    #[test]
    fn build_manual_paste_result_fields() {
        let result = build_manual_paste_result("please paste manually".to_string());
        assert!(!result.success);
        assert!(result.needs_manual_paste);
        assert_eq!(result.message, "please paste manually");
    }

    // --- render_template_text ---

    #[test]
    fn render_template_text_substitutes_variables() {
        let mut values = HashMap::new();
        values.insert("name".to_string(), "world".to_string());
        let result =
            render_template_text("hello {{name}}", &values).expect("render should succeed");
        assert_eq!(result, "hello world");
    }

    #[test]
    fn render_template_text_no_variables() {
        let values = HashMap::new();
        let result = render_template_text("plain text", &values).expect("render should succeed");
        assert_eq!(result, "plain text");
    }

    #[test]
    fn render_template_text_missing_variable_returns_error() {
        let values = HashMap::new();
        let error = render_template_text("hello {{name}}", &values)
            .expect_err("missing variable should fail");
        assert!(error.contains("Missing template values"));
    }

    // --- get_insert_flow_thresholds ---

    #[test]
    fn text_thresholds_have_nonzero_timeouts() {
        let t = get_insert_flow_thresholds(false);
        assert!(t.clipboard_ready_timeout_ms > 0);
        assert!(t.clipboard_poll_interval_ms > 0);
        assert!(t.focus_confirm_timeout_ms > 0);
        assert!(t.focus_poll_interval_ms > 0);
        assert!(t.focus_unconfirmable_wait_ms > 0);
        assert!(t.post_paste_restore_delay_ms > 0);
    }

    #[test]
    fn file_thresholds_are_larger_than_text() {
        let text = get_insert_flow_thresholds(false);
        let file = get_insert_flow_thresholds(true);
        assert!(file.clipboard_ready_timeout_ms > text.clipboard_ready_timeout_ms);
        assert!(file.focus_confirm_timeout_ms > text.focus_confirm_timeout_ms);
        assert!(file.focus_unconfirmable_wait_ms > text.focus_unconfirmable_wait_ms);
        assert!(file.post_paste_restore_delay_ms > text.post_paste_restore_delay_ms);
    }

    // --- build_focus_restore_plan ---

    #[test]
    fn single_token_text_has_no_extra_waits() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::SingleToken,
                &WindowBehaviorMode::Normal,
                false
            ),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn single_token_file_requests_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::SingleToken,
                &WindowBehaviorMode::AlwaysOnTop,
                true,
            ),
            FocusRestorePlan {
                transition_wait_ms: 0,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    #[test]
    fn multi_token_always_on_top_waits_and_restores_once() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::MultiToken,
                &WindowBehaviorMode::AlwaysOnTop,
                false,
            ),
            FocusRestorePlan {
                transition_wait_ms: MULTI_TOKEN_AOT_HIDE_WAIT_MS,
                restore_focus_after_transition: true,
                post_restore_wait_ms: MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn multi_token_non_aot_waits_without_immediate_restore() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::MultiToken,
                &WindowBehaviorMode::Minimize,
                false
            ),
            FocusRestorePlan {
                transition_wait_ms: MULTI_TOKEN_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: false,
            }
        );
    }

    #[test]
    fn multi_token_file_keeps_file_focus_nudge() {
        assert_eq!(
            build_focus_restore_plan(
                InsertFlowKind::MultiToken,
                &WindowBehaviorMode::Normal,
                true
            ),
            FocusRestorePlan {
                transition_wait_ms: MULTI_TOKEN_TRANSITION_WAIT_MS,
                restore_focus_after_transition: false,
                post_restore_wait_ms: 0,
                restore_focus_for_file_payload: true,
            }
        );
    }

    // --- FocusAnchorRect ---

    #[test]
    fn focus_anchor_rect_serialization_roundtrip() {
        let rect = FocusAnchorRect {
            x: 100,
            y: 200,
            width: 800,
            height: 600,
        };
        let json = serde_json::to_string(&rect).expect("serialize");
        let deserialized: FocusAnchorRect = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(deserialized.x, 100);
        assert_eq!(deserialized.y, 200);
        assert_eq!(deserialized.width, 800);
        assert_eq!(deserialized.height, 600);
    }

    // --- CopyPasteResult ---

    #[test]
    fn copy_paste_result_serialization_roundtrip() {
        let result = CopyPasteResult {
            success: true,
            message: "ok".to_string(),
            needs_manual_paste: false,
        };
        let json = serde_json::to_string(&result).expect("serialize");
        let deserialized: CopyPasteResult = serde_json::from_str(&json).expect("deserialize");
        assert!(deserialized.success);
        assert!(!deserialized.needs_manual_paste);
        assert_eq!(deserialized.message, "ok");
    }
}
