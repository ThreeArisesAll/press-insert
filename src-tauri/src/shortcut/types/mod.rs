//! Shared types, constants, and helpers for the shortcut (insert) subsystem.
//!
//! * [`core`] — type definitions, constants, pure helpers.
//! * [`insert_part`] — insert-part building (template rendering, file validation).
//! * [`diagnostics`] — insert-capability diagnostics (test-only).

pub(crate) mod core;
#[cfg(test)]
pub(crate) mod diagnostics;
pub(crate) mod insert_part;

pub use core::{
    get_insert_flow_thresholds, CopyPasteResult, FocusAnchorContext, FocusAnchorRect,
    InsertFlowKind, InsertFlowThresholds, InsertPart, InsertPartInput, PasteHotkeyMode,
    COMBO_AOT_HIDE_WAIT_MS, COMBO_FOCUS_STABILIZE_WAIT_MS, COMBO_TRANSITION_WAIT_MS,
    IMAGE_CLIPBOARD_POLL_INTERVAL_MS, IMAGE_CLIPBOARD_READY_TIMEOUT_MS,
    IMAGE_FOCUS_CONFIRM_TIMEOUT_MS, IMAGE_FOCUS_POLL_INTERVAL_MS, IMAGE_FOCUS_STABILITY_TIMEOUT_MS,
    IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS, IMAGE_POST_PASTE_RESTORE_DELAY_MS,
    INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS, TEXT_CLIPBOARD_POLL_INTERVAL_MS,
    TEXT_CLIPBOARD_READY_TIMEOUT_MS, TEXT_FOCUS_CONFIRM_TIMEOUT_MS, TEXT_FOCUS_POLL_INTERVAL_MS,
    TEXT_FOCUS_STABILITY_TIMEOUT_MS, TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS,
    TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

pub(crate) use core::{
    build_focus_restore_plan, build_insert_success_result, build_manual_paste_result,
    ClipboardWriteMode, FocusPreparationOptions, FocusRestorePlan, APP_WINDOW_TITLE_SUBSTR,
};

pub(crate) use insert_part::{
    detect_skippable_file_payload_error, format_insert_sequence_part_error,
    prepare_combo_insert_parts, prepare_insert_part_from_content,
    prepare_insert_parts_from_contents, renderable_text_for_content,
    should_skip_file_prepare_error, should_skip_insert_part_copy_error,
};

// Test-only re-exports consumed by shortcut/tests.rs.
#[cfg(test)]
pub(crate) use {
    core::is_file_path_unavailable_error,
    diagnostics::build_insert_capability_diagnostics,
    insert_part::prepare_insert_part_from_combo_input,
};
