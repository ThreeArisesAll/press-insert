//! Shared types, enums, constants, and helper functions for the shortcut module.
//!
//! # Module split
//!
//! * [`core`] — pure type definitions, constants, and pure helper functions.
//! * [`insert_part`] — insert-part building logic (template rendering, media
//!   validation).
//! * [`diagnostics`] — insert-capability diagnostics (test-only).

pub(crate) mod core;
#[cfg(test)]
pub(crate) mod diagnostics;
pub(crate) mod insert_part;

// ---------------------------------------------------------------------------
// Re-exports — pub items
// ---------------------------------------------------------------------------

pub use core::{
    // Functions
    get_insert_flow_thresholds,
    CopyPasteResult,
    FocusAnchorContext,
    // Types
    FocusAnchorRect,
    InsertFlowKind,

    InsertFlowThresholds,
    InsertPart,
    InsertPartInput,
    PasteHotkeyMode,
    COMBO_AOT_HIDE_WAIT_MS,
    COMBO_FOCUS_STABILIZE_WAIT_MS,
    COMBO_TRANSITION_WAIT_MS,

    IMAGE_CLIPBOARD_POLL_INTERVAL_MS,
    // Constants (pub items only—APP_WINDOW_TITLE_SUBSTR is crate-internal)
    IMAGE_CLIPBOARD_READY_TIMEOUT_MS,
    IMAGE_FOCUS_CONFIRM_TIMEOUT_MS,
    IMAGE_FOCUS_POLL_INTERVAL_MS,
    IMAGE_FOCUS_STABILITY_TIMEOUT_MS,
    IMAGE_FOCUS_UNCONFIRMABLE_WAIT_MS,
    IMAGE_POST_PASTE_RESTORE_DELAY_MS,
    INTER_PART_FILE_DELAY_MS,
    INTER_PART_TEXT_DELAY_MS,
    TEXT_CLIPBOARD_POLL_INTERVAL_MS,
    TEXT_CLIPBOARD_READY_TIMEOUT_MS,
    TEXT_FOCUS_CONFIRM_TIMEOUT_MS,
    TEXT_FOCUS_POLL_INTERVAL_MS,
    TEXT_FOCUS_STABILITY_TIMEOUT_MS,
    TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS,
    TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

// ---------------------------------------------------------------------------
// Re-exports — crate-internal items
// ---------------------------------------------------------------------------

pub(crate) use core::{
    build_insert_success_result, build_manual_paste_result, detect_insert_runtime_context,
    ClipboardWriteMode, FocusPreparationOptions, FocusRestorePlan, APP_WINDOW_TITLE_SUBSTR,
};

// Re-exported for test code in shortcut/tests.rs.
#[cfg(test)]
pub(crate) use core::is_file_path_unavailable_error;

pub(crate) use insert_part::{
    detect_skippable_file_payload_error, format_insert_sequence_part_error,
    prepare_combo_insert_parts, prepare_insert_part_from_content,
    prepare_insert_parts_from_contents, renderable_text_for_content,
    should_skip_file_prepare_error, should_skip_insert_part_copy_error,
};

// Re-exported for test code in shortcut/tests.rs.
#[cfg(test)]
pub(crate) use insert_part::prepare_insert_part_from_combo_input;

// --- load_paste_hotkey_mode_from_db has been moved to paste.rs ---

#[cfg(test)]
pub(crate) use diagnostics::build_insert_capability_diagnostics;
