/// Integration tests that protect the insert-flow timeout and poll-interval
/// constants from accidental regressions.
///
/// These tests assert *upper bounds* so that nobody can silently increase a
/// timeout without updating this file (and therefore making a conscious
/// decision).  They also assert basic ordering invariants (e.g. file
/// timeouts should be larger than text timeouts for the same stage).
use pi_lib::shortcut::types::{
    get_insert_flow_thresholds, FILE_CLIPBOARD_POLL_INTERVAL_MS, FILE_CLIPBOARD_READY_TIMEOUT_MS,
    FILE_FOCUS_CONFIRM_TIMEOUT_MS, FILE_FOCUS_POLL_INTERVAL_MS, FILE_FOCUS_STABILITY_TIMEOUT_MS,
    FILE_FOCUS_UNCONFIRMABLE_WAIT_MS, FILE_POST_PASTE_RESTORE_DELAY_MS, INTER_PART_FILE_DELAY_MS,
    INTER_PART_TEXT_DELAY_MS, MULTI_TOKEN_AOT_HIDE_WAIT_MS, MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS,
    MULTI_TOKEN_TRANSITION_WAIT_MS, TEXT_CLIPBOARD_POLL_INTERVAL_MS,
    TEXT_CLIPBOARD_READY_TIMEOUT_MS, TEXT_FOCUS_CONFIRM_TIMEOUT_MS, TEXT_FOCUS_POLL_INTERVAL_MS,
    TEXT_FOCUS_STABILITY_TIMEOUT_MS, TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS,
    TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

// ---------------------------------------------------------------------------
// Clipboard thresholds
// ---------------------------------------------------------------------------

#[test]
fn text_clipboard_ready_timeout_under_200ms() {
    assert!(
        TEXT_CLIPBOARD_READY_TIMEOUT_MS <= 200,
        "TEXT_CLIPBOARD_READY_TIMEOUT_MS ({}) exceeds 200 ms — text clipboard should settle fast",
        TEXT_CLIPBOARD_READY_TIMEOUT_MS,
    );
}

#[test]
fn file_clipboard_ready_timeout_under_600ms() {
    assert!(
        FILE_CLIPBOARD_READY_TIMEOUT_MS <= 600,
        "FILE_CLIPBOARD_READY_TIMEOUT_MS ({}) exceeds 600 ms — file clipboard should settle within 600 ms",
        FILE_CLIPBOARD_READY_TIMEOUT_MS,
    );
}

#[test]
fn file_clipboard_ready_longer_than_text() {
    assert!(
        FILE_CLIPBOARD_READY_TIMEOUT_MS > TEXT_CLIPBOARD_READY_TIMEOUT_MS,
        "file clipboard ready timeout should be longer than text",
    );
}

// ---------------------------------------------------------------------------
// Focus confirmation thresholds
// ---------------------------------------------------------------------------

#[test]
fn text_focus_confirm_timeout_under_700ms() {
    assert!(
        TEXT_FOCUS_CONFIRM_TIMEOUT_MS <= 700,
        "TEXT_FOCUS_CONFIRM_TIMEOUT_MS ({}) exceeds 700 ms",
        TEXT_FOCUS_CONFIRM_TIMEOUT_MS,
    );
}

#[test]
fn file_focus_confirm_timeout_under_1500ms() {
    assert!(
        FILE_FOCUS_CONFIRM_TIMEOUT_MS <= 1500,
        "FILE_FOCUS_CONFIRM_TIMEOUT_MS ({}) exceeds 1500 ms",
        FILE_FOCUS_CONFIRM_TIMEOUT_MS,
    );
}

#[test]
fn file_focus_confirm_longer_than_text() {
    assert!(
        FILE_FOCUS_CONFIRM_TIMEOUT_MS > TEXT_FOCUS_CONFIRM_TIMEOUT_MS,
        "file focus confirm timeout should be longer than text",
    );
}

// ---------------------------------------------------------------------------
// Poll intervals — these affect CPU usage; keep them reasonable
// ---------------------------------------------------------------------------

#[test]
fn clipboard_poll_intervals_under_50ms() {
    assert!(
        TEXT_CLIPBOARD_POLL_INTERVAL_MS <= 50,
        "TEXT_CLIPBOARD_POLL_INTERVAL_MS ({}) too high — will feel laggy",
        TEXT_CLIPBOARD_POLL_INTERVAL_MS,
    );
    assert!(
        FILE_CLIPBOARD_POLL_INTERVAL_MS <= 50,
        "FILE_CLIPBOARD_POLL_INTERVAL_MS ({}) too high — will feel laggy",
        FILE_CLIPBOARD_POLL_INTERVAL_MS,
    );
}

#[test]
fn focus_poll_intervals_under_80ms() {
    assert!(
        TEXT_FOCUS_POLL_INTERVAL_MS <= 80,
        "TEXT_FOCUS_POLL_INTERVAL_MS ({}) too high",
        TEXT_FOCUS_POLL_INTERVAL_MS,
    );
    assert!(
        FILE_FOCUS_POLL_INTERVAL_MS <= 80,
        "FILE_FOCUS_POLL_INTERVAL_MS ({}) too high",
        FILE_FOCUS_POLL_INTERVAL_MS,
    );
}

// ---------------------------------------------------------------------------
// Fallback waits — these are invisible delays; keep them tight
// ---------------------------------------------------------------------------

#[test]
fn unconfirmable_waits_under_400ms() {
    assert!(
        TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS <= 200,
        "TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS ({}) too high",
        TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS,
    );
    assert!(
        FILE_FOCUS_UNCONFIRMABLE_WAIT_MS <= 400,
        "FILE_FOCUS_UNCONFIRMABLE_WAIT_MS ({}) too high",
        FILE_FOCUS_UNCONFIRMABLE_WAIT_MS,
    );
}

#[test]
fn focus_stability_timeout_under_350ms() {
    // Text uses 0 (no stability wait), only file has one
    assert!(
        FILE_FOCUS_STABILITY_TIMEOUT_MS <= 350,
        "FILE_FOCUS_STABILITY_TIMEOUT_MS ({}) too high",
        FILE_FOCUS_STABILITY_TIMEOUT_MS,
    );
}

#[test]
fn text_focus_stability_is_zero() {
    assert_eq!(
        TEXT_FOCUS_STABILITY_TIMEOUT_MS, 0,
        "text content should not need a focus stability wait",
    );
}

// ---------------------------------------------------------------------------
// Post-paste restore delays
// ---------------------------------------------------------------------------

#[test]
fn post_paste_restore_delays_under_200ms() {
    assert!(
        TEXT_POST_PASTE_RESTORE_DELAY_MS <= 150,
        "TEXT_POST_PASTE_RESTORE_DELAY_MS ({}) too high",
        TEXT_POST_PASTE_RESTORE_DELAY_MS,
    );
    assert!(
        FILE_POST_PASTE_RESTORE_DELAY_MS <= 200,
        "FILE_POST_PASTE_RESTORE_DELAY_MS ({}) too high",
        FILE_POST_PASTE_RESTORE_DELAY_MS,
    );
}

// ---------------------------------------------------------------------------
// Combo-specific delays
// ---------------------------------------------------------------------------

#[test]
fn combo_delays_under_200ms() {
    assert!(
        MULTI_TOKEN_AOT_HIDE_WAIT_MS <= 200,
        "MULTI_TOKEN_AOT_HIDE_WAIT_MS ({}) too high",
        MULTI_TOKEN_AOT_HIDE_WAIT_MS,
    );
    assert!(
        MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS <= 200,
        "MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS ({}) too high",
        MULTI_TOKEN_FOCUS_STABILIZE_WAIT_MS,
    );
    assert!(
        MULTI_TOKEN_TRANSITION_WAIT_MS <= 200,
        "MULTI_TOKEN_TRANSITION_WAIT_MS ({}) too high",
        MULTI_TOKEN_TRANSITION_WAIT_MS,
    );
}

#[test]
fn inter_part_delays_under_200ms() {
    assert!(
        INTER_PART_TEXT_DELAY_MS <= 150,
        "INTER_PART_TEXT_DELAY_MS ({}) too high — slows down multi token insert",
        INTER_PART_TEXT_DELAY_MS,
    );
    assert!(
        INTER_PART_FILE_DELAY_MS <= 200,
        "INTER_PART_FILE_DELAY_MS ({}) too high — slows down multi token insert",
        INTER_PART_FILE_DELAY_MS,
    );
}

// ---------------------------------------------------------------------------
// get_insert_flow_thresholds() consistency
// ---------------------------------------------------------------------------

#[test]
fn thresholds_struct_matches_text_constants() {
    let t = get_insert_flow_thresholds(false);

    assert_eq!(
        t.clipboard_ready_timeout_ms,
        TEXT_CLIPBOARD_READY_TIMEOUT_MS
    );
    assert_eq!(
        t.clipboard_poll_interval_ms,
        TEXT_CLIPBOARD_POLL_INTERVAL_MS
    );
    assert_eq!(t.focus_confirm_timeout_ms, TEXT_FOCUS_CONFIRM_TIMEOUT_MS);
    assert_eq!(t.focus_poll_interval_ms, TEXT_FOCUS_POLL_INTERVAL_MS);
    assert_eq!(
        t.focus_unconfirmable_wait_ms,
        TEXT_FOCUS_UNCONFIRMABLE_WAIT_MS
    );
    assert_eq!(
        t.file_focus_stability_timeout_ms,
        TEXT_FOCUS_STABILITY_TIMEOUT_MS
    );
    assert_eq!(
        t.post_paste_restore_delay_ms,
        TEXT_POST_PASTE_RESTORE_DELAY_MS
    );
}

#[test]
fn thresholds_struct_matches_file_constants() {
    let t = get_insert_flow_thresholds(true);

    assert_eq!(
        t.clipboard_ready_timeout_ms,
        FILE_CLIPBOARD_READY_TIMEOUT_MS
    );
    assert_eq!(
        t.clipboard_poll_interval_ms,
        FILE_CLIPBOARD_POLL_INTERVAL_MS
    );
    assert_eq!(t.focus_confirm_timeout_ms, FILE_FOCUS_CONFIRM_TIMEOUT_MS);
    assert_eq!(t.focus_poll_interval_ms, FILE_FOCUS_POLL_INTERVAL_MS);
    assert_eq!(
        t.focus_unconfirmable_wait_ms,
        FILE_FOCUS_UNCONFIRMABLE_WAIT_MS
    );
    assert_eq!(
        t.file_focus_stability_timeout_ms,
        FILE_FOCUS_STABILITY_TIMEOUT_MS
    );
    assert_eq!(
        t.post_paste_restore_delay_ms,
        FILE_POST_PASTE_RESTORE_DELAY_MS
    );
}
