//! Shared types, constants, and helpers for the shortcut (insert) subsystem.
//!
//! * [`core`] — type definitions, constants, pure helpers.
//! * [`insert_part`] — insert-part building (template rendering, file validation).

pub(crate) mod core;
pub(crate) mod insert_part;

pub use core::{
    get_insert_flow_thresholds, CopyPasteResult, FocusAnchorContext, FocusAnchorRect,
    InsertFlowThresholds, InsertPart, InsertPartInput, PasteHotkeyMode,
    FILE_CLIPBOARD_POLL_INTERVAL_MS, FILE_CLIPBOARD_READY_TIMEOUT_MS,
    FILE_FOCUS_CONFIRM_TIMEOUT_MS, FILE_FOCUS_POLL_INTERVAL_MS, FILE_FOCUS_STABILITY_TIMEOUT_MS,
    FILE_POST_PASTE_RESTORE_DELAY_MS, INTER_PART_FILE_DELAY_MS, INTER_PART_TEXT_DELAY_MS,
    MULTI_TOKEN_AOT_HIDE_WAIT_MS, MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS,
    MULTI_TOKEN_TRANSITION_WAIT_MS, PER_PART_FOCUS_RESTORE_POLL_MS,
    PER_PART_FOCUS_RESTORE_TIMEOUT_MS, TEXT_CLIPBOARD_POLL_INTERVAL_MS,
    TEXT_CLIPBOARD_READY_TIMEOUT_MS, TEXT_FOCUS_CONFIRM_TIMEOUT_MS, TEXT_FOCUS_POLL_INTERVAL_MS,
    TEXT_FOCUS_STABILITY_TIMEOUT_MS, TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

pub(crate) use core::{build_focus_restore_plan, FocusRestorePlan, APP_WINDOW_TITLE_SUBSTR};

pub(crate) use insert_part::{
    assemble_insertable, detect_skippable_file_payload_error, format_insert_sequence_part_error,
    renderable_text_for_content, should_skip_insert_part_copy_error, InsertAssembleSource,
};

#[cfg(test)]
pub(crate) use {
    core::is_file_path_unavailable_error,
    insert_part::{
        prepare_insert_part_from_multi_token_input, prepare_insert_parts_from_contents,
        prepare_multi_token_insert_parts,
    },
};
