#[cfg(windows)]
use super::clipboard_ops::copy_file_path_to_file_list_clipboard_windows;
use super::clipboard_ops::is_clipboard_ready_for_content;
use super::foreground::update_target_window_from_observed;
#[cfg(not(windows))]
use super::foreground::{has_target_window_focus, is_focus_confirmation_supported};
use super::insert_flow::activate_main_window_input_flow;
use super::types::{
    build_insert_capability_diagnostics, detect_skippable_file_payload_error,
    format_insert_sequence_part_error, get_insert_flow_thresholds, is_file_path_unavailable_error,
    prepare_combo_insert_parts, prepare_insert_part_from_combo_input,
    prepare_insert_part_from_content, should_skip_file_prepare_error,
    should_skip_insert_part_copy_error, ClipboardWriteMode, InsertPart, InsertPartInput,
    PasteHotkeyMode,
};
use crate::database::{Content, ContentType};
use crate::insert_session::{
    active_insert_session, begin_insert_session_atomic, build_macos_application_handle,
    build_macos_focus_handle, clear_insert_session, derive_focus_target,
    end_main_window_input_flow, ensure_insert_session_available, foreground_matches_target_window,
    set_main_window_visibility, target_window_has_strong_target, ForegroundWindowInfo,
    InsertSessionGuard, InsertSessionOwner, InsertTargetIdentity, InsertTargetStrength,
    ShortcutGlobalState,
};
use crate::insert_types::DirectInsertListenerStatus;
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

fn make_content(
    content_type: ContentType,
    text_value: Option<&str>,
    file_path: Option<&str>,
) -> Content {
    Content {
        file_path: file_path.map(|v| v.to_string()),
        id: 1,
        rapid_id: 1,
        library_id: 1,
        content_type,
        text_value: text_value.map(|v| v.to_string()),
        note_text: None,
        tags: vec![],
        is_starred: false,
        position: 0,
        created_at: 0,
        updated_at: 0,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    }
}

fn make_template_values(entries: &[(&str, &str)]) -> HashMap<String, String> {
    entries
        .iter()
        .map(|(key, value)| ((*key).to_string(), (*value).to_string()))
        .collect()
}

#[test]
fn prepare_text_insert_part_from_content() {
    let content = make_content(ContentType::Text, Some("hello"), None);
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("text insert part should resolve");

    assert_eq!(insert_part, InsertPart::Text("hello".to_string()));
}

#[test]
fn prepare_text_insert_part_from_content_renders_template_variables() {
    let content = make_content(ContentType::Text, Some("hello {{name}}"), None);
    let template_values = make_template_values(&[("name", "world")]);

    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("text insert part should render template values");

    assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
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
        Some("File file not found: C:/tmp/missing.mp4".to_string())
    );
    assert_eq!(
        detect_skippable_file_payload_error(&InsertPart::FilePath("".to_string())),
        Some("File path is empty".to_string())
    );
}

#[test]
fn prepare_text_insert_part_from_content_keeps_empty_rendered_text() {
    let content = make_content(ContentType::Text, Some(""), None);
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("empty text is still a valid single insert payload");

    assert_eq!(insert_part, InsertPart::Text(String::new()));
}

#[test]
fn prepare_file_insert_part_from_content() {
    let content = make_content(ContentType::File, None, Some("C:\\tmp\\image.png"));
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("file insert part should resolve");

    assert_eq!(
        insert_part,
        InsertPart::FilePath("C:\\tmp\\image.png".to_string())
    );
}

#[test]
fn prepare_video_file_insert_part_from_content() {
    let content = make_content(ContentType::File, None, Some("C:\\tmp\\clip.mp4"));
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("video file insert part should resolve");

    assert_eq!(
        insert_part,
        InsertPart::FilePath("C:\\tmp\\clip.mp4".to_string())
    );
}

#[test]
fn reject_text_insert_part_without_text_value() {
    let content = make_content(ContentType::Text, None, None);
    let template_values = HashMap::new();
    let error = prepare_insert_part_from_content(&content, &template_values)
        .expect_err("missing text should fail");
    assert!(error.contains("no text value"));
}

#[test]
fn reject_file_insert_part_without_path() {
    let content = make_content(ContentType::File, None, None);
    let template_values = HashMap::new();
    let error = prepare_insert_part_from_content(&content, &template_values)
        .expect_err("missing file path should fail");
    assert!(error.contains("no file path"));
}

#[test]
fn reject_video_file_insert_part_without_path() {
    let content = make_content(ContentType::File, None, None);
    let template_values = HashMap::new();
    let error = prepare_insert_part_from_content(&content, &template_values)
        .expect_err("missing file path should fail");
    assert!(error.contains("no file path"));
}

#[test]
fn prepare_audio_file_insert_part_from_content() {
    let content = make_content(ContentType::File, None, Some("C:\\tmp\\clip.mp3"));
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("audio file insert part should resolve");

    assert_eq!(
        insert_part,
        InsertPart::FilePath("C:\\tmp\\clip.mp3".to_string())
    );
}

#[test]
fn reject_audio_file_insert_part_without_path() {
    let content = make_content(ContentType::File, None, None);
    let template_values = HashMap::new();
    let error = prepare_insert_part_from_content(&content, &template_values)
        .expect_err("missing file path should fail");
    assert!(error.contains("no file path"));
}

#[test]
fn insert_part_resolution_stays_target_app_agnostic_for_all_supported_types() {
    let template_values = make_template_values(&[("name", "world")]);
    let cases = vec![
        (
            make_content(ContentType::Text, Some("hello {{name}}"), None),
            InsertPart::Text("hello world".to_string()),
        ),
        (
            make_content(ContentType::File, None, Some("C:\\tmp\\image.png")),
            InsertPart::FilePath("C:\\tmp\\image.png".to_string()),
        ),
    ];

    for (content, expected) in cases {
        let part = prepare_insert_part_from_content(&content, &template_values)
            .expect("supported content type should resolve without target-app gating");
        assert_eq!(part, expected);
    }
}

#[test]
fn prepare_combo_text_part_renders_template_variables() {
    let part = InsertPartInput {
        kind: "text".to_string(),
        text: Some("hello {{name}}".to_string()),
        file_path: None,
    };
    let template_values = make_template_values(&[("name", "world")]);

    let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
        .expect("combo text part should render")
        .expect("rendered combo text should not be filtered out");

    assert_eq!(insert_part, InsertPart::Text("hello world".to_string()));
}

#[test]
fn prepare_combo_text_part_filters_empty_rendered_text() {
    let part = InsertPartInput {
        kind: "text".to_string(),
        text: Some(String::new()),
        file_path: None,
    };
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
        .expect("empty combo text should be filtered");

    assert_eq!(insert_part, None);
}

#[test]
fn prepare_combo_file_part_filters_blank_path() {
    let part = InsertPartInput {
        kind: "file".to_string(),
        text: None,
        file_path: Some("   ".to_string()),
    };
    let template_values = HashMap::new();

    let insert_part = prepare_insert_part_from_combo_input(part, &template_values)
        .expect("blank file path should be filtered");

    assert_eq!(insert_part, None);
}

#[test]
fn reject_combo_text_part_without_payload() {
    let part = InsertPartInput {
        kind: "text".to_string(),
        text: None,
        file_path: None,
    };
    let template_values = HashMap::new();

    let error = prepare_insert_part_from_combo_input(part, &template_values)
        .expect_err("missing combo text payload should fail");

    assert!(error.contains("Text combo part is missing text payload"));
}

#[test]
fn reject_combo_part_with_unsupported_kind() {
    let part = InsertPartInput {
        kind: "pdf".to_string(),
        text: None,
        file_path: None,
    };
    let template_values = HashMap::new();

    let error = prepare_insert_part_from_combo_input(part, &template_values)
        .expect_err("unsupported combo kind should fail");

    assert!(error.contains("Unsupported combo part kind"));
}

#[test]
fn format_insert_sequence_part_error_preserves_caller_specific_wording() {
    assert_eq!(
        format_insert_sequence_part_error("copy", "combo part", 2, "clipboard denied"),
        "Failed to copy combo part 2: clipboard denied"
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
        "File file not found: C:/tmp/clip.mp4"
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
    let parts = vec![
        InsertPart::Text("Alpha".to_string()),
        InsertPart::FilePath("C:/tmp/missing.mp4".to_string()),
        InsertPart::FilePath("C:/tmp/image.png".to_string()),
        InsertPart::FilePath("C:/tmp/missing.mp3".to_string()),
    ];

    let mut copied_part_indices: Vec<usize> = Vec::new();
    let mut skipped_part_indices: Vec<usize> = Vec::new();

    for (index, part) in parts.iter().enumerate() {
        let copy_outcome: Result<ClipboardWriteMode, String> = match index {
            0 => Ok(ClipboardWriteMode::Text),
            1 => Err("File file not found: C:/tmp/missing.mp4".to_string()),
            2 => Ok(ClipboardWriteMode::FileList),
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
fn file_prepare_failures_are_skippable_for_single_insert() {
    assert!(should_skip_file_prepare_error(
        ContentType::File,
        "Content has no file path"
    ));
    assert!(should_skip_file_prepare_error(
        ContentType::File,
        "file not found: /tmp/missing.mp4"
    ));
    assert!(should_skip_file_prepare_error(
        ContentType::File,
        "path is empty"
    ));
    assert!(!should_skip_file_prepare_error(
        ContentType::Text,
        "Content has no text value"
    ));
}

#[test]
fn prepare_combo_insert_parts_matches_single_insert_text_normalization() {
    let content = make_content(ContentType::Text, Some("hello {{name}}"), None);
    let template_values = make_template_values(&[("name", "world")]);

    let single_part = prepare_insert_part_from_content(&content, &template_values)
        .expect("single insert text should resolve");
    let combo_parts = prepare_combo_insert_parts(
        vec![InsertPartInput {
            kind: "text".to_string(),
            text: Some("hello {{name}}".to_string()),
            file_path: None,
        }],
        &template_values,
    )
    .expect("combo insert text should resolve");

    assert_eq!(combo_parts, vec![single_part]);
}

#[test]
fn insert_flow_thresholds_set_unconfirmable_focus_wait() {
    let text_thresholds = get_insert_flow_thresholds(false);
    let image_thresholds = get_insert_flow_thresholds(true);

    assert!(
        text_thresholds.focus_unconfirmable_wait_ms > 0,
        "text fallback wait should be configured"
    );
    assert!(
        image_thresholds.focus_unconfirmable_wait_ms > text_thresholds.focus_unconfirmable_wait_ms,
        "image fallback wait should be longer than text"
    );
}

#[test]
fn image_clipboard_readiness_rejects_text_only_clipboard() {
    let _clipboard_guard = clipboard_test_lock();
    let content = make_content(ContentType::File, None, Some("C:\\tmp\\placeholder.png"));
    let mut clipboard = match arboard::Clipboard::new() {
        Ok(clipboard) => clipboard,
        Err(_) => return,
    };
    let set_result = retry_clipboard_result(12, 25, || {
        clipboard
            .set_text("press-insert-clipboard-readiness-test")
            .map_err(|e| e.to_string())
    });
    if set_result.is_err() {
        return;
    }

    for _ in 0..12 {
        if !is_clipboard_ready_for_content(&content, false) {
            return;
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    panic!("image payload should not be considered ready when clipboard only has text");
}

#[test]
fn keep_existing_target_window_when_observed_foreground_is_app_window() {
    let state = ShortcutGlobalState::new();
    let external_window = ForegroundWindowInfo {
        window_title: Some("WeChat".to_string()),
        process_name: Some("PID: 999999".to_string()),
        window_handle: Some("0x123".to_string()),
        focus_handle: Some("0xabc".to_string()),
        window_id: None,
    };
    let app_window = ForegroundWindowInfo {
        window_title: Some("PressInsert".to_string()),
        process_name: Some(format!("PID: {}", std::process::id())),
        window_handle: Some("0x456".to_string()),
        focus_handle: Some("0xdef".to_string()),
        window_id: None,
    };

    let first = update_target_window_from_observed(&state, external_window.clone(), "[test]")
        .expect("update_target_window_from_observed should succeed");
    assert_eq!(first.window_handle, external_window.window_handle);

    let second = update_target_window_from_observed(&state, app_window, "[test]")
        .expect("update_target_window_from_observed should succeed");
    assert_eq!(second.window_handle, external_window.window_handle);
}

#[test]
fn derive_focus_target_prefers_focus_handle() {
    let window = ForegroundWindowInfo {
        window_title: Some("Editor".to_string()),
        process_name: Some("PID: 42".to_string()),
        window_handle: Some("0x111".to_string()),
        focus_handle: Some("0x222".to_string()),
        window_id: None,
    };

    assert_eq!(
        derive_focus_target(&window),
        Some(InsertTargetIdentity {
            key: "focus:0x222".to_string(),
            strength: InsertTargetStrength::Strong,
        })
    );
}

#[test]
fn derive_focus_target_falls_back_to_strong_window_handle() {
    let window = ForegroundWindowInfo {
        window_title: Some("Editor".to_string()),
        process_name: Some("PID: 42".to_string()),
        window_handle: Some("0x111".to_string()),
        focus_handle: Some("   ".to_string()),
        window_id: None,
    };

    assert_eq!(
        derive_focus_target(&window),
        Some(InsertTargetIdentity {
            key: "window:0x111".to_string(),
            strength: InsertTargetStrength::Strong,
        })
    );
}

#[test]
fn derive_focus_target_marks_process_only_identity_as_weak() {
    let window = ForegroundWindowInfo {
        window_title: Some("macOS Application".to_string()),
        process_name: Some("12345".to_string()),
        window_handle: None,
        focus_handle: None,
        window_id: None,
    };

    let target = derive_focus_target(&window).expect("process-only identity should exist");
    assert_eq!(target.key, "process:12345");
    assert_eq!(target.strength, InsertTargetStrength::Weak);
    assert!(!target.is_strong());
}

#[test]
fn derive_focus_target_rejects_blank_values() {
    let window = ForegroundWindowInfo {
        window_title: Some("Unsupported Session".to_string()),
        process_name: Some("   ".to_string()),
        window_handle: Some("   ".to_string()),
        focus_handle: Some("   ".to_string()),
        window_id: None,
    };

    assert_eq!(derive_focus_target(&window), None);
}

#[test]
fn target_window_requires_strong_target_for_focus_confirmation() {
    let state = ShortcutGlobalState::new();
    *state.target_window.lock().expect("lock should succeed") = Some(ForegroundWindowInfo {
        window_title: Some("macOS Application".to_string()),
        process_name: Some("12345".to_string()),
        window_handle: None,
        focus_handle: None,
        window_id: None,
    });

    assert!(
        !target_window_has_strong_target(&state).unwrap_or(false),
        "process-only targets must not be treated as focus-confirmable"
    );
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
fn insert_capability_diagnostics_report_macos_application_scope_when_window_confirmation_missing() {
    let diagnostics = build_insert_capability_diagnostics(
        "macos",
        "macos",
        "application",
        false,
        DirectInsertListenerStatus {
            ready: false,
            mode: "unavailable".to_string(),
            detail: Some("Passive listener failed to start.".to_string()),
        },
        PasteHotkeyMode::Standard,
    );

    assert_eq!(diagnostics.confirmation_scope, "application");
    assert!(!diagnostics.window_confirmation_available);
    assert!(!diagnostics.direct_insert_listener_ready);
    assert!(diagnostics
        .summary
        .contains("frontmost application, but not a focused window title"));
}

#[test]
fn insert_capability_diagnostics_report_macos_window_scope_when_available() {
    let diagnostics = build_insert_capability_diagnostics(
        "macos",
        "macos",
        "window",
        true,
        DirectInsertListenerStatus {
            ready: true,
            mode: "grab".to_string(),
            detail: Some("Global keyboard grab is active.".to_string()),
        },
        PasteHotkeyMode::Standard,
    );

    assert_eq!(diagnostics.confirmation_scope, "window");
    assert!(diagnostics.window_confirmation_available);
    assert!(diagnostics.direct_insert_listener_ready);
    assert!(diagnostics
        .details
        .iter()
        .any(|detail: &String| detail.contains("window title enrichment is available")));
}

#[test]
fn insert_capability_diagnostics_report_unsupported_platform_as_limited() {
    let diagnostics = build_insert_capability_diagnostics(
        "unsupported",
        "unsupported",
        "limited",
        false,
        DirectInsertListenerStatus {
            ready: true,
            mode: "listen".to_string(),
            detail: Some("Passive listener is active.".to_string()),
        },
        PasteHotkeyMode::Standard,
    );

    assert_eq!(diagnostics.confirmation_scope, "limited");
    assert!(diagnostics.summary.contains("unsupported"));
    assert!(diagnostics
        .summary
        .contains("limited insertion-confirmation mode"));
}

#[test]
fn foreground_matching_prefers_focus_handle_when_available() {
    let target_window = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
        window_id: Some(42),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
        window_id: Some(42),
    };

    assert!(foreground_matches_target_window(
        &target_window,
        &current_window
    ));
}

#[test]
fn foreground_matching_falls_back_to_window_handle() {
    let target_window = ForegroundWindowInfo {
        window_title: Some("TextEdit".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("   ".to_string()),
        window_id: None,
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Another Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: None,
        window_id: None,
    };

    assert!(foreground_matches_target_window(
        &target_window,
        &current_window
    ));
}

#[test]
fn foreground_matching_falls_back_to_app_when_window_differs() {
    // Same app (window_handle), different window (focus_handle #wid) → must
    // match at app level. macOS restore is app-level, so window-level mismatch
    // must not produce a hard false (would skip backspace / abort Phase 2).
    let target_window = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
        window_id: Some(42),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Other Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:99".to_string()),
        window_id: Some(99),
    };

    assert!(foreground_matches_target_window(
        &target_window,
        &current_window
    ));
}

#[test]
fn foreground_matching_rejects_different_app() {
    // Different app → no match at any level.
    let target_window = ForegroundWindowInfo {
        window_title: Some("Draft".to_string()),
        process_name: Some("com.apple.TextEdit".to_string()),
        window_handle: Some("bundle:com.apple.TextEdit".to_string()),
        focus_handle: Some("bundle:com.apple.TextEdit#wid:42".to_string()),
        window_id: Some(42),
    };
    let current_window = ForegroundWindowInfo {
        window_title: Some("Page".to_string()),
        process_name: Some("com.apple.Safari".to_string()),
        window_handle: Some("bundle:com.apple.Safari".to_string()),
        focus_handle: Some("bundle:com.apple.Safari#wid:77".to_string()),
        window_id: Some(77),
    };

    assert!(!foreground_matches_target_window(
        &target_window,
        &current_window
    ));
}

#[test]
fn direct_insert_session_blocks_main_window_owner() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::DirectInsert,
        Some(InsertTargetIdentity {
            key: "window:0x123".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");

    let error = ensure_insert_session_available(&state, InsertSessionOwner::MainWindow)
        .expect_err("main window flow should be blocked by direct insert");
    assert!(error.contains("Direct Insert is active"));
}

#[test]
fn direct_insert_guard_is_blocked_by_main_window_input_flow() {
    // Symmetric session-lock: DirectInsert cannot force-end an active
    // MainWindow session.  It receives the same conflict error that
    // MainWindow gets when DirectInsert is active.
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::MainWindow,
        Some(InsertTargetIdentity {
            key: "window:0xmain".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");
    set_main_window_visibility(&state, true).expect("visibility update should succeed");

    let guard_result = InsertSessionGuard::new(
        &state,
        InsertSessionOwner::DirectInsert,
        Some(InsertTargetIdentity {
            key: "window:0xdirect".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    );

    let error = match guard_result {
        Ok(_) => panic!("direct insert should be blocked by main window session"),
        Err(e) => e,
    };

    assert!(
        error.contains("Main window input flow is active"),
        "error should mention main window conflict, got: {error}"
    );

    // MainWindow session should remain unchanged.
    let active_session = active_insert_session(&state)
        .expect("active_insert_session should succeed")
        .expect("session should exist");
    assert_eq!(active_session.owner, InsertSessionOwner::MainWindow);
    assert!(
        *state
            .is_window_visible
            .lock()
            .expect("visibility lock should succeed"),
        "window visibility should remain unchanged"
    );
}

#[test]
fn activate_main_window_input_flow_is_blocked_by_direct_insert_session() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::DirectInsert,
        Some(InsertTargetIdentity {
            key: "window:0xdirect".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");

    let error = activate_main_window_input_flow(
        &state,
        Some(InsertTargetIdentity {
            key: "window:0xmain".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
        || Ok(()),
    )
    .expect_err("main window flow should be blocked while direct insert is active");

    assert!(error.contains("Direct Insert is active"));
    assert_eq!(
        active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .expect("direct insert session should remain active")
            .target,
        Some(InsertTargetIdentity {
            key: "window:0xdirect".to_string(),
            strength: InsertTargetStrength::Strong,
        })
    );
    assert!(!*state
        .is_window_visible
        .lock()
        .expect("visibility lock should succeed"));
}

#[test]
fn late_main_window_cleanup_does_not_clear_direct_insert_session() {
    // When a DirectInsert session is active, a late call to
    // end_main_window_input_flow (which clears the MainWindow owner only)
    // should not affect the DirectInsert session.
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::DirectInsert,
        Some(InsertTargetIdentity {
            key: "window:0xdirect".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");

    end_main_window_input_flow(&state).expect("late main window cleanup should complete safely");

    let active_session = active_insert_session(&state)
        .expect("active_insert_session should succeed")
        .expect("direct insert session should remain active");
    assert_eq!(active_session.owner, InsertSessionOwner::DirectInsert);
    assert_eq!(
        active_session.target,
        Some(InsertTargetIdentity {
            key: "window:0xdirect".to_string(),
            strength: InsertTargetStrength::Strong,
        })
    );
    assert!(!*state
        .is_window_visible
        .lock()
        .expect("visibility lock should succeed"));
}

#[test]
fn insert_session_preserves_weak_target_metadata() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::DirectInsert,
        Some(InsertTargetIdentity {
            key: "process:12345".to_string(),
            strength: InsertTargetStrength::Weak,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");

    let session = active_insert_session(&state)
        .expect("active_insert_session should succeed")
        .expect("session should exist");
    let target = session.target.expect("target metadata should be stored");
    assert_eq!(target.key, "process:12345");
    assert_eq!(target.strength, InsertTargetStrength::Weak);
    assert!(!target.is_strong());
}

#[test]
fn clear_insert_session_only_removes_matching_owner() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::DirectInsert,
        Some(InsertTargetIdentity {
            key: "window:0x123".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");

    clear_insert_session(&state, InsertSessionOwner::MainWindow)
        .expect("clear_insert_session should succeed");
    assert_eq!(
        active_insert_session(&state)
            .expect("active_insert_session should succeed")
            .map(|session| session.owner),
        Some(InsertSessionOwner::DirectInsert)
    );

    clear_insert_session(&state, InsertSessionOwner::DirectInsert)
        .expect("clear_insert_session should succeed");
    assert!(active_insert_session(&state)
        .expect("active_insert_session should succeed")
        .is_none());
}

#[test]
fn end_main_window_input_flow_clears_session_and_visibility() {
    let state = ShortcutGlobalState::new();
    begin_insert_session_atomic(
        &state,
        InsertSessionOwner::MainWindow,
        Some(InsertTargetIdentity {
            key: "window:0x123".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
    )
    .expect("begin_insert_session_atomic should succeed");
    set_main_window_visibility(&state, true).expect("visibility update should succeed");

    end_main_window_input_flow(&state).expect("main window flow cleanup should succeed");

    assert!(active_insert_session(&state)
        .expect("active_insert_session should succeed")
        .is_none());
    assert!(!*state
        .is_window_visible
        .lock()
        .expect("visibility lock should succeed"));
}

#[test]
fn activate_main_window_input_flow_rolls_back_when_window_activation_fails() {
    let state = ShortcutGlobalState::new();

    let error = activate_main_window_input_flow(
        &state,
        Some(InsertTargetIdentity {
            key: "window:0x123".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
        || Err("boom".to_string()),
    )
    .expect_err("window activation failure should bubble up");

    assert_eq!(error, "boom");
    assert!(active_insert_session(&state)
        .expect("active_insert_session should succeed")
        .is_none());
    assert!(!*state
        .is_window_visible
        .lock()
        .expect("visibility lock should succeed"));
}

#[cfg(not(windows))]
#[test]
fn non_windows_focus_checks_require_target_window_handle() {
    let state = ShortcutGlobalState::new();
    assert!(
        !has_target_window_focus(&state),
        "non-windows focus check must not pass without a previous target handle"
    );
    assert!(
        !is_focus_confirmation_supported(&state),
        "focus confirmation should not be supported without a previous target handle"
    );
}

#[cfg(not(windows))]
#[test]
fn non_windows_focus_checks_reject_blank_target_window_handle() {
    let state = ShortcutGlobalState::new();
    *state.target_window.lock().expect("lock should succeed") = Some(ForegroundWindowInfo {
        window_title: Some("test".to_string()),
        process_name: Some("PID: 1".to_string()),
        window_handle: Some("   ".to_string()),
        focus_handle: None,
        window_id: None,
    });

    assert!(
        !has_target_window_focus(&state),
        "blank handle must never be treated as focused"
    );
    assert!(
        !is_focus_confirmation_supported(&state),
        "blank handle must never enable focus confirmation"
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
        clipboard_win::set_clipboard_string("stale-text")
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
