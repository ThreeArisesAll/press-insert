#[cfg(windows)]
use super::clipboard_ops::copy_file_path_to_file_list_clipboard_windows;
use super::clipboard_ops::is_clipboard_ready_for_insert_part;
#[cfg(not(windows))]
use super::foreground::has_target_application_focus;
use super::foreground::update_target_application_from_observed;
use super::insert_flow::activate_main_window_input_flow;
use super::types::{
    detect_skippable_file_payload_error, format_insert_sequence_part_error,
    is_file_path_unavailable_error, prepare_insert_part_from_multi_token_input,
    prepare_multi_token_insert_parts, should_skip_insert_part_copy_error, InsertPart,
    InsertPartInput,
};
use crate::insert_session::{
    begin_insert_session_atomic, build_macos_application_handle, build_macos_focus_handle,
    clear_insert_session, end_main_window_input_flow, foreground_matches_target_application,
    lock_active_session, ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner,
    ShortcutGlobalState,
};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

fn clipboard_test_lock() -> std::sync::MutexGuard<'static, ()> {
    static CLIPBOARD_TEST_MUTEX: OnceLock<Mutex<()>> = OnceLock::new();
    CLIPBOARD_TEST_MUTEX
        .get_or_init(|| Mutex::new(()))
        .lock()
        .expect("clipboard test mutex poisoned")
}

fn retry_clipboard_result<T>(
    attempts: usize,
    delay_ms: u64,
    mut op: impl FnMut() -> Result<T, String>,
) -> Result<T, String> {
    let mut last_error = String::new();
    for attempt in 0..attempts {
        match op() {
            Ok(value) => return Ok(value),
            Err(error) => {
                last_error = error;
                if attempt + 1 < attempts {
                    std::thread::sleep(Duration::from_millis(delay_ms));
                }
            }
        }
    }

    Err(last_error)
}

fn make_template_values(entries: &[(&str, &str)]) -> HashMap<String, String> {
    entries
        .iter()
        .map(|(key, value)| ((*key).to_string(), (*value).to_string()))
        .collect()
}

#[test]
fn skipped_file_precheck_matches_unavailable_payload_contract() {
    assert_eq!(
        detect_skippable_file_payload_error(&InsertPart::FilePath("   ".to_string())),
        Some("File path is empty".to_string())
    );
    assert_eq!(
        detect_skippable_file_payload_error(&InsertPart::FilePath(
            "C:/tmp/missing.mp4".to_string()
        )),
        Some("File not found: C:/tmp/missing.mp4".to_string())
    );
    assert_eq!(
        detect_skippable_file_payload_error(&InsertPart::FilePath("".to_string())),
        Some("File path is empty".to_string())
    );
}

#[test]
fn prepare_multi_token_text_part_renders_template_variables() {
    let part = InsertPartInput {
        kind: "text".to_string(),
        text: Some("hello {{name}}".to_string()),
        file_path: None,
    };
    let template_values = make_template_values(&[("name", "world")]);

    let insert_part = prepare_insert_part_from_multi_token_input(part, &template_values)
        .expect("multi token text part should render")
        .expect("rendered multi token text should not be filtered out");

    assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
}

#[test]
fn prepare_multi_token_text_part_filters_empty_rendered_text() {
    let part = InsertPartInput {
        kind: "text".to_string(),
        text: Some(String::new()),
        file_path: None,
    };
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_multi_token_input(part, &template_values)
        .expect("empty multi token text should be filtered");

    assert_eq!(insert_part, None);
}

#[test]
fn prepare_multi_token_parts_drops_empty_template_result_before_planning() {
    let parts = vec![
        InsertPartInput {
            kind: "text".to_string(),
            text: Some("{{first}}".to_string()),
            file_path: None,
        },
        InsertPartInput {
            kind: "text".to_string(),
            text: Some("Tail".to_string()),
            file_path: None,
        },
    ];
    let template_values = make_template_values(&[("first", "")]);

    let prepared = prepare_multi_token_insert_parts(parts, &template_values)
        .expect("remaining rendered content should be insertable");

    assert_eq!(prepared, vec![InsertPart::Text("Tail".to_string())]);
}

#[test]
fn prepare_multi_token_file_part_filters_blank_path() {
    let part = InsertPartInput {
        kind: "file".to_string(),
        text: None,
        file_path: Some("   ".to_string()),
    };
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_multi_token_input(part, &template_values)
        .expect("blank file path should be filtered");

    assert_eq!(insert_part, None);
}

#[test]
fn reject_multi_token_text_part_without_payload() {
    let part = InsertPartInput {
        kind: "text".to_string(),
        text: None,
        file_path: None,
    };
    let template_values = HashMap::new();

    let error = prepare_insert_part_from_multi_token_input(part, &template_values)
        .expect_err("missing multi token text payload should fail");

    assert!(error.contains("Text multi token part is missing text payload"));
}

#[test]
fn reject_multi_token_part_with_unsupported_kind() {
    let part = InsertPartInput {
        kind: "pdf".to_string(),
        text: None,
        file_path: None,
    };
    let template_values = HashMap::new();

    let error = prepare_insert_part_from_multi_token_input(part, &template_values)
        .expect_err("unsupported multi token kind should fail");

    assert!(error.contains("Unsupported multi token part kind"));
}

#[test]
fn format_insert_sequence_part_error_preserves_caller_specific_wording() {
    assert_eq!(
        format_insert_sequence_part_error("copy", "multi token part", 2, "clipboard denied"),
        "Failed to copy multi token part 2: clipboard denied"
    );
    assert_eq!(
        format_insert_sequence_part_error("paste", "insert part", 1, "hotkey blocked"),
        "Failed to paste insert part 1: hotkey blocked"
    );
}

#[test]
fn file_payload_errors_match_skip_detection_rules() {
    assert!(is_file_path_unavailable_error("File path is empty"));
    assert!(is_file_path_unavailable_error(
        "File not found: C:/tmp/clip.mp4"
    ));
    assert!(is_file_path_unavailable_error(
        "Failed to resolve file path: access denied"
    ));
    assert!(!is_file_path_unavailable_error(
        "Failed to access clipboard: permission denied"
    ));
}

#[test]
fn sequence_copy_rules_skip_file_errors_and_keep_supported_parts() {
    let parts = [
        InsertPart::Text("Alpha".to_string()),
        InsertPart::FilePath("C:/tmp/missing.mp4".to_string()),
        InsertPart::FilePath("C:/tmp/image.png".to_string()),
        InsertPart::FilePath("C:/tmp/missing.mp3".to_string()),
    ];

    let mut copied_part_indices: Vec<usize> = Vec::new();
    let mut skipped_part_indices: Vec<usize> = Vec::new();

    for (index, part) in parts.iter().enumerate() {
        let copy_outcome: Result<(), String> = match index {
            0 => Ok(()),
            1 => Err("File not found: C:/tmp/missing.mp4".to_string()),
            2 => Ok(()),
            3 => Err("File path is empty".to_string()),
            _ => unreachable!(),
        };

        match copy_outcome {
            Ok(_) => copied_part_indices.push(index + 1),
            Err(error) => {
                if should_skip_insert_part_copy_error(part, &error) {
                    skipped_part_indices.push(index + 1);
                    continue;
                }
                panic!("copy error should have been skippable for file part: {error}");
            }
        }
    }

    assert_eq!(copied_part_indices, vec![1, 3]);
    assert_eq!(skipped_part_indices, vec![2, 4]);
}

#[test]
fn text_copy_failure_stays_non_skippable() {
    let text_part = InsertPart::Text("Alpha".to_string());
    let copy_error = "Failed to access clipboard: denied";

    assert!(!should_skip_insert_part_copy_error(&text_part, copy_error));
    assert_eq!(
        format_insert_sequence_part_error("copy", "insert part", 1, copy_error),
        "Failed to copy insert part 1: Failed to access clipboard: denied"
    );
}

#[test]
fn file_list_clipboard_readiness_rejects_text_only_clipboard() {
    let _clipboard_guard = clipboard_test_lock();
    let mut clipboard = match arboard::Clipboard::new() {
        Ok(clipboard) => clipboard,
        Err(_) => return,
    };
    let set_result = retry_clipboard_result(12, 25, || {
        clipboard
            .set_text("__pi_test__clipboard-readiness")
            .map_err(|e| e.to_string())
    });
    if set_result.is_err() {
        return;
    }

    let part = InsertPart::FilePath("C:\\tmp\\placeholder.png".to_string());

    for _ in 0..12 {
        if !is_clipboard_ready_for_insert_part(&part) {
            return;
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    panic!("file-list payload should not be considered ready when clipboard only has text");
}

#[test]
fn keep_existing_target_application_when_observed_foreground_is_app_window() {
    let state = ShortcutGlobalState::new();
    let external_window = ForegroundWindowInfo {
        window_title: Some("WeChat".to_string()),
        process_name: Some("PID: 999999".to_string()),
        window_handle: Some("0x123".to_string()),
        focus_handle: Some("0xabc".to_string()),
    };
    let app_window = ForegroundWindowInfo {
        window_title: Some("PressInsert".to_string()),
        process_name: Some(format!("PID: {}", std::process::id())),
        window_handle: Some("0x456".to_string()),
        focus_handle: Some("0xdef".to_string()),
    };

    let first = update_target_application_from_observed(&state, external_window.clone(), "[test]")
        .expect("update_target_application_from_observed should succeed");
    assert_eq!(first.window_handle, external_window.window_handle);

    let second = update_target_application_from_observed(&state, app_window, "[test]")
        .expect("update_target_application_from_observed should succeed");
    assert_eq!(second.window_handle, external_window.window_handle);
}

#[test]
fn macos_application_handle_prefers_bundle_identifier() {
    assert_eq!(
        build_macos_application_handle(Some("com.apple.TextEdit"), Some(42)),
        Some("bundle:com.apple.TextEdit".to_string())
    );
}

#[test]
fn macos_application_handle_falls_back_to_pid() {
    assert_eq!(
        build_macos_application_handle(Some("   "), Some(42)),
        Some("pid:42".to_string())
    );
    assert_eq!(build_macos_application_handle(None, Some(0)), None);
}

#[test]
fn macos_focus_handle_requires_app_handle_and_window_id() {
    // P1-3 Option C: focus_handle now uses kCGWindowNumber (stable integer
    // window ID) instead of mutable window title.
    assert_eq!(
        build_macos_focus_handle(Some("bundle:com.apple.TextEdit"), Some(42)),
        Some("bundle:com.apple.TextEdit#wid:42".to_string())
    );
    assert_eq!(
        build_macos_focus_handle(Some("bundle:com.apple.TextEdit"), None),
        None
    );
}

#[test]
fn foreground_matching_prefers_focus_handle_when_available() {
    let target_application = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
    };

    assert!(foreground_matches_target_application(
        &target_application,
        &current_window
    ));
}

#[test]
fn foreground_matching_falls_back_to_window_handle() {
    let target_application = ForegroundWindowInfo {
        window_title: Some("TextEdit".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("   ".to_string()),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Another Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: None,
    };

    assert!(foreground_matches_target_application(
        &target_application,
        &current_window
    ));
}

#[test]
fn foreground_matching_falls_back_to_app_when_window_differs() {
    // Same app (window_handle), different window (focus_handle #wid) → must
    // match at app level. macOS restore is app-level, so window-level mismatch
    // must not produce a hard false (would skip backspace / abort Phase 2).
    let target_application = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Other Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:99".to_string()),
    };

    assert!(foreground_matches_target_application(
        &target_application,
        &current_window
    ));
}

#[test]
fn foreground_matching_rejects_different_app() {
    // Different app → no match at any level.
    let target_application = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Page".to_string()),
        process_name: Some("com.apple.Safari".to_string()),
        window_handle: Some("bundle:com.apple.Safari".to_string()),
        focus_handle: Some("bundle:com.apple.Safari#wid:77".to_string()),
    };

    assert!(!foreground_matches_target_application(
        &target_application,
        &current_window
    ));
}

#[test]
fn direct_insert_session_blocks_main_window_owner() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(&state, InsertSessionOwner::DirectInsert)
        .expect("begin_insert_session_atomic should succeed");

    let error = begin_insert_session_atomic(&state, InsertSessionOwner::MainWindow)
        .expect_err("main window flow should be blocked by direct insert");
    assert!(error.contains("Direct Insert is active"));
}

#[test]
fn direct_insert_guard_is_blocked_by_main_window_input_flow() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(&state, InsertSessionOwner::MainWindow)
        .expect("begin_insert_session_atomic should succeed");

    let guard_result = InsertSessionGuard::new(&state, InsertSessionOwner::DirectInsert);

    let error = match guard_result {
        Ok(_) => panic!("direct insert should be blocked by main window session"),
        Err(e) => e,
    };

    assert!(
        error.contains("Main window input flow is active"),
        "error should mention main window conflict, got: {error}"
    );

    let guard = lock_active_session(&state).expect("lock_active_session should succeed");
    let active_session = guard.as_ref().expect("session should exist");
    assert_eq!(*active_session, InsertSessionOwner::MainWindow);
}

#[test]
fn activate_main_window_input_flow_is_blocked_by_direct_insert_session() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(&state, InsertSessionOwner::DirectInsert)
        .expect("begin_insert_session_atomic should succeed");

    let error = activate_main_window_input_flow(&state, || Ok(()))
        .expect_err("main window flow should be blocked while direct insert is active");

    assert!(error.contains("Direct Insert is active"));
    let guard = lock_active_session(&state).expect("lock_active_session should succeed");
    let session = guard
        .as_ref()
        .expect("direct insert session should remain active");
    assert_eq!(*session, InsertSessionOwner::DirectInsert);
}

#[test]
fn late_main_window_cleanup_does_not_clear_direct_insert_session() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(&state, InsertSessionOwner::DirectInsert)
        .expect("begin_insert_session_atomic should succeed");

    end_main_window_input_flow(&state).expect("late main window cleanup should complete safely");

    let guard = lock_active_session(&state).expect("lock_active_session should succeed");
    let active_session = guard
        .as_ref()
        .expect("direct insert session should remain active");
    assert_eq!(*active_session, InsertSessionOwner::DirectInsert);
}

#[test]
fn clear_insert_session_only_removes_matching_owner() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(&state, InsertSessionOwner::DirectInsert)
        .expect("begin_insert_session_atomic should succeed");

    clear_insert_session(&state, InsertSessionOwner::MainWindow)
        .expect("clear_insert_session should succeed");
    assert_eq!(
        lock_active_session(&state)
            .expect("lock_active_session should succeed")
            .as_ref()
            .copied(),
        Some(InsertSessionOwner::DirectInsert)
    );

    clear_insert_session(&state, InsertSessionOwner::DirectInsert)
        .expect("clear_insert_session should succeed");
    assert!(lock_active_session(&state)
        .expect("lock_active_session should succeed")
        .is_none());
}

#[test]
fn end_main_window_input_flow_clears_session() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(&state, InsertSessionOwner::MainWindow)
        .expect("begin_insert_session_atomic should succeed");

    end_main_window_input_flow(&state).expect("main window flow cleanup should succeed");

    assert!(lock_active_session(&state)
        .expect("lock_active_session should succeed")
        .is_none());
}

#[test]
fn activate_main_window_input_flow_rolls_back_when_window_activation_fails() {
    let state = ShortcutGlobalState::new();

    let error = activate_main_window_input_flow(&state, || Err("boom".to_string()))
        .expect_err("window activation failure should bubble up");

    assert_eq!(error, "boom");
    assert!(lock_active_session(&state)
        .expect("lock_active_session should succeed")
        .is_none());
}

#[cfg(not(windows))]
#[test]
fn non_windows_focus_checks_require_target_application_handle() {
    let target_application = ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: None,
        focus_handle: None,
    };
    assert!(
        !has_target_application_focus(&target_application),
        "non-windows focus check must not pass without a previous target handle"
    );
}

#[cfg(not(windows))]
#[test]
fn non_windows_focus_checks_reject_blank_target_application_handle() {
    let state = ShortcutGlobalState::new();
    *state
        .target_application
        .lock()
        .expect("lock should succeed") = Some(ForegroundWindowInfo {
        window_title: Some("test".to_string()),
        process_name: Some("PID: 1".to_string()),
        window_handle: Some("   ".to_string()),
        focus_handle: None,
    });

    let target_application = state
        .target_application_snapshot()
        .expect("target application should exist");
    assert!(
        !has_target_application_focus(&target_application),
        "blank handle must never be treated as focused"
    );
}

#[cfg(windows)]
#[test]
fn file_list_write_clears_stale_unicode_text_format() {
    let _clipboard_guard = clipboard_test_lock();
    use std::fs;
    use tempfile::tempdir;

    let dir = tempdir().expect("temp dir");
    let media_path = dir.path().join("roundtrip.mp4");
    fs::write(&media_path, b"not-a-real-video-but-valid-file").expect("write test file");
    let path_str = media_path.to_string_lossy().to_string();

    retry_clipboard_result(12, 30, || {
        let _open_guard = clipboard_win::Clipboard::new_attempts(10)
            .map_err(|error| format!("open clipboard: {}", error))?;
        clipboard_win::set_clipboard_string("__pi_test__stale-text")
            .map_err(|error| format!("seed stale unicode text: {}", error))
    })
    .expect("seed stale unicode text");

    retry_clipboard_result(12, 30, || {
        copy_file_path_to_file_list_clipboard_windows(&path_str)
    })
    .expect("copy file list to clipboard");

    retry_clipboard_result(12, 30, || {
        let _open_guard = clipboard_win::Clipboard::new_attempts(10)
            .map_err(|error| format!("open clipboard: {}", error))?;

        if !clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_HDROP) {
            return Err("CF_HDROP is not available yet".to_string());
        }

        if clipboard_win::raw::is_format_avail(clipboard_win::formats::CF_UNICODETEXT) {
            return Err("CF_UNICODETEXT should be cleared when writing CF_HDROP".to_string());
        }

        Ok(())
    })
    .expect("verify file-list write clears stale unicode text format");
}
