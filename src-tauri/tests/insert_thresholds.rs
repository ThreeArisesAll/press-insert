use pi_lib::shortcut::types::{
    get_insert_flow_thresholds, FILE_CLIPBOARD_POLL_INTERVAL_MS, FILE_CLIPBOARD_READY_TIMEOUT_MS,
    FILE_FOCUS_CONFIRM_TIMEOUT_MS, FILE_FOCUS_POLL_INTERVAL_MS, FILE_FOCUS_STABILITY_TIMEOUT_MS,
    FILE_POST_PASTE_RESTORE_DELAY_MS, TEXT_CLIPBOARD_POLL_INTERVAL_MS,
    TEXT_CLIPBOARD_READY_TIMEOUT_MS, TEXT_FOCUS_CONFIRM_TIMEOUT_MS, TEXT_FOCUS_POLL_INTERVAL_MS,
    TEXT_FOCUS_STABILITY_TIMEOUT_MS, TEXT_POST_PASTE_RESTORE_DELAY_MS,
};

#[test]
fn thresholds_struct_matches_text_constants() {
    let thresholds = get_insert_flow_thresholds(false);

    assert_eq!(
        thresholds.clipboard_ready_timeout_ms,
        TEXT_CLIPBOARD_READY_TIMEOUT_MS
    );
    assert_eq!(
        thresholds.clipboard_poll_interval_ms,
        TEXT_CLIPBOARD_POLL_INTERVAL_MS
    );
    assert_eq!(
        thresholds.focus_confirm_timeout_ms,
        TEXT_FOCUS_CONFIRM_TIMEOUT_MS
    );
    assert_eq!(
        thresholds.focus_poll_interval_ms,
        TEXT_FOCUS_POLL_INTERVAL_MS
    );
    assert_eq!(
        thresholds.file_focus_stability_timeout_ms,
        TEXT_FOCUS_STABILITY_TIMEOUT_MS
    );
    assert_eq!(
        thresholds.post_paste_restore_delay_ms,
        TEXT_POST_PASTE_RESTORE_DELAY_MS
    );
}

#[test]
fn thresholds_struct_matches_file_constants() {
    let thresholds = get_insert_flow_thresholds(true);

    assert_eq!(
        thresholds.clipboard_ready_timeout_ms,
        FILE_CLIPBOARD_READY_TIMEOUT_MS
    );
    assert_eq!(
        thresholds.clipboard_poll_interval_ms,
        FILE_CLIPBOARD_POLL_INTERVAL_MS
    );
    assert_eq!(
        thresholds.focus_confirm_timeout_ms,
        FILE_FOCUS_CONFIRM_TIMEOUT_MS
    );
    assert_eq!(
        thresholds.focus_poll_interval_ms,
        FILE_FOCUS_POLL_INTERVAL_MS
    );
    assert_eq!(
        thresholds.file_focus_stability_timeout_ms,
        FILE_FOCUS_STABILITY_TIMEOUT_MS
    );
    assert_eq!(
        thresholds.post_paste_restore_delay_ms,
        FILE_POST_PASTE_RESTORE_DELAY_MS
    );
}
