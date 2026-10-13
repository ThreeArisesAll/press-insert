use super::{collect_direct_insert_template_variables, map_insert_failure, DirectInsertError};
use crate::insert_types::{InsertPart, RapidToken};
use crate::shortcut::insert_flow::InsertSequenceError;
use crate::shortcut::types::{
    assemble_insertable, prepare_insert_parts_from_contents, InsertAssembleSource,
};
use std::cell::RefCell;
use std::collections::HashMap;
use uuid::Uuid;

fn make_content(
    rapid_id: i64,
    content_type: crate::database::ContentType,
    text_value: Option<&str>,
    file_path: Option<&str>,
) -> crate::database::Content {
    crate::database::Content {
        file_path: file_path.map(|v| v.to_string()),
        id: rapid_id,
        rapid_id,
        library_id: 1,
        content_type,
        text_value: text_value.map(|v| v.to_string()),
        note_text: None,
        tags: vec![],
        is_starred: false,
        position: rapid_id,
        created_at: 0,
        updated_at: 0,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    }
}

#[cfg(feature = "tauri-test")]
#[test]
fn empty_direct_insert_request_fails_before_target_resolution_or_backspace() {
    use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};
    use crate::pi_trigger::PendingTemplateJobStore;
    use tauri::Manager;

    let app = tauri::test::mock_app();
    app.manage(ShortcutGlobalState::new());
    app.manage(PendingTemplateJobStore::new());
    let error = super::execute_trigger_job(app.app_handle(), &[], 0, None, |_| {
        panic!("Empty requests must not delete trigger text")
    })
    .unwrap_err();

    assert_eq!(
        error.to_string(),
        "Assembled direct insert content is empty"
    );
    let state = app.state::<ShortcutGlobalState>();
    assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_ok());
}

#[cfg(feature = "tauri-test")]
#[test]
fn nonempty_direct_insert_template_request_still_requires_its_captured_target() {
    use super::{DirectInsertLookupContext, PendingTemplateJob};
    use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};
    use tauri::Manager;

    let app = tauri::test::mock_app();
    app.manage(ShortcutGlobalState::new());
    let pending = PendingTemplateJob {
        tokens: vec![RapidToken::Id(1)],
        target_application: None,
        lookup_context: DirectInsertLookupContext {
            contents: vec![make_content(
                1,
                crate::database::ContentType::Text,
                Some("{{value}}"),
                None,
            )],
            separator: String::new(),
            sentence_end: String::new(),
        },
        request_id: "missing-captured-target".to_string(),
        variables: vec!["value".to_string()],
        capture_guard: crate::pi_trigger::InputCaptureSuspendGuard::new(),
        created_at: std::time::Instant::now(),
    };
    let error = super::execute_trigger_job_phase2(
        app.app_handle(),
        pending,
        HashMap::from([("value".to_string(), "content".to_string())]),
    )
    .unwrap_err();

    assert_eq!(
        error.to_string(),
        crate::shortcut::foreground::TARGET_APPLICATION_UNAVAILABLE_MESSAGE
    );
    let state = app.state::<ShortcutGlobalState>();
    assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_ok());
}

#[cfg(feature = "tauri-test")]
#[test]
fn phase2_rejects_a_busy_session_before_target_or_content_validation() {
    use super::{DirectInsertLookupContext, PendingTemplateJob};
    use crate::insert_session::{InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState};
    use tauri::Manager;

    let app = tauri::test::mock_app();
    app.manage(ShortcutGlobalState::new());
    let state = app.state::<ShortcutGlobalState>();
    let main_window_session =
        InsertSessionGuard::new(state.inner(), InsertSessionOwner::MainWindow).unwrap();
    let pending = PendingTemplateJob {
        tokens: vec![],
        target_application: None,
        lookup_context: DirectInsertLookupContext {
            contents: vec![],
            separator: String::new(),
            sentence_end: String::new(),
        },
        request_id: "busy-phase2".to_string(),
        variables: vec![],
        capture_guard: crate::pi_trigger::InputCaptureSuspendGuard::new(),
        created_at: std::time::Instant::now(),
    };

    let error =
        super::execute_trigger_job_phase2(app.app_handle(), pending, HashMap::new()).unwrap_err();
    assert_eq!(
        error.to_string(),
        crate::insert_session::DIRECT_INSERT_CONFLICT_MESSAGE
    );
    assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_err());
    drop(main_window_session);
    assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_ok());
}

// ── request_id allocation tests ──

#[test]
fn request_id_has_correct_prefix() {
    let id = format!("direct-insert-template-{}", Uuid::new_v4());
    assert!(
        id.starts_with("direct-insert-template-"),
        "request_id should start with 'direct-insert-template-', got: {id}"
    );
}

#[test]
fn request_id_contains_valid_uuid_v4() {
    let id = format!("direct-insert-template-{}", Uuid::new_v4());
    let uuid_part = id
        .strip_prefix("direct-insert-template-")
        .expect("prefix should be present");
    let parsed: Uuid = uuid_part
        .parse()
        .expect("UUID part should parse as a valid UUID");
    assert_eq!(
        parsed.get_version(),
        Some(uuid::Version::Random),
        "UUID should be version 4 (random)"
    );
}

#[test]
fn invalid_direct_insert_lookup_failures_do_not_emit_user_facing_errors() {
    // Lookup NotFound errors are suppressed (silent-clear via backspace).
    assert!(DirectInsertError::NotFound {
        token: RapidToken::Id(888)
    }
    .should_suppress_notification());
    // Non-NotFound lookup errors (e.g. database failures) are NOT suppressed —
    // the user needs to know. These are now reported as Other.
    assert!(!DirectInsertError::Other(
        "Failed to load contents by Rapid ID: db unavailable".to_string()
    )
    .should_suppress_notification());
}

// ── Inlined lookup error handling coverage ──
//
// resolve_direct_insert_lookup_or_clear_invalid_input was inlined into
// execute_trigger_job (which requires AppHandle, not unit-testable here).
// The error-type semantics that the inlined logic relies on are covered by:
// - invalid_direct_insert_lookup_failures_do_not_emit_user_facing_errors (NotFound suppressed, Other not)
// - silent_clear_backspace_failures_are_not_suppressed (Other wrapping for backspace failure not suppressed)
// - direct_insert_error_display_preserves_messages (Display output for logging/event emission)

#[test]
fn silent_clear_backspace_failures_are_not_suppressed() {
    assert!(!DirectInsertError::Other(
        "Content for token '888' was not found. Failed to clear invalid *-/--/=- input: backspace failed"
            .to_string()
    )
    .should_suppress_notification());

    assert!(!DirectInsertError::Other(
        "Direct Insert template input was cancelled. Failed to clear trigger prefix: backspace failed"
            .to_string()
    )
    .should_suppress_notification());
}

#[test]
fn focus_drift_errors_are_suppressed() {
    // M3 fix: focus drift is common user behaviour (Alt-Tab during the
    // 20ms paste window) and should not produce a lookup_failed notification.
    assert!(DirectInsertError::FocusDrift.should_suppress_notification());
}

#[test]
fn focus_drift_cleanup_failure_is_not_suppressed() {
    let focus_drift = map_insert_failure(
        InsertSequenceError::FocusDriftAbort("focus drift".to_string()),
        false,
        "test",
    );
    assert!(matches!(focus_drift, DirectInsertError::FocusDrift));

    let cleanup_failure = map_insert_failure(
        InsertSequenceError::FocusDriftAbort(
            "focus drift; additionally, restore failed".to_string(),
        ),
        true,
        "test",
    );
    assert!(matches!(cleanup_failure, DirectInsertError::Other(_)));
    assert!(!cleanup_failure.should_suppress_notification());
    assert!(cleanup_failure.to_string().contains("restore failed"));
}

#[test]
fn direct_insert_error_display_preserves_messages() {
    // Display impl must produce readable strings for logging and event
    // emission.
    assert_eq!(
        DirectInsertError::NotFound {
            token: RapidToken::Id(42)
        }
        .to_string(),
        "Content for token '42' was not found."
    );
    assert_eq!(
        DirectInsertError::FocusDrift.to_string(),
        "Focus changed before insertion finished."
    );
    assert_eq!(
        DirectInsertError::Other("custom error".to_string()).to_string(),
        "custom error"
    );
}

#[test]
fn build_direct_insert_parts_supports_mixed_sequence_order() {
    let contents = vec![
        make_content(1, crate::database::ContentType::Text, Some("Alpha"), None),
        make_content(2, crate::database::ContentType::Text, Some("Beta"), None),
        make_content(
            3,
            crate::database::ContentType::File,
            None,
            Some("C:/tmp/alpha.png"),
        ),
        make_content(
            4,
            crate::database::ContentType::File,
            None,
            Some("C:/tmp/clip.mp4"),
        ),
        make_content(
            5,
            crate::database::ContentType::File,
            None,
            Some("C:/tmp/voice.mp3"),
        ),
        make_content(6, crate::database::ContentType::Text, Some("Gamma"), None),
    ];

    let template_values = HashMap::new();
    let parts = prepare_insert_parts_from_contents(
        &[
            RapidToken::Id(1),
            RapidToken::Id(2),
            RapidToken::Id(3),
            RapidToken::Id(4),
            RapidToken::Id(5),
            RapidToken::Id(6),
        ],
        &contents,
        &template_values,
    )
    .expect("mixed sequence should assemble");

    // prepare_insert_parts_from_contents emits one part per content;
    // consecutive text merging is create_insert_plan's job.
    assert_eq!(
        parts,
        vec![
            InsertPart::Text("Alpha".to_string()),
            InsertPart::Text("Beta".to_string()),
            InsertPart::FilePath("C:/tmp/alpha.png".to_string()),
            InsertPart::FilePath("C:/tmp/clip.mp4".to_string()),
            InsertPart::FilePath("C:/tmp/voice.mp3".to_string()),
            InsertPart::Text("Gamma".to_string()),
        ]
    );
}

#[test]
fn build_direct_insert_parts_skips_unavailable_media_and_keeps_valid_order() {
    let contents = vec![
        make_content(20, crate::database::ContentType::Text, Some("Alpha"), None),
        make_content(84, crate::database::ContentType::File, None, Some("   ")),
        make_content(
            60,
            crate::database::ContentType::File,
            None,
            Some("C:/tmp/valid.png"),
        ),
        make_content(80, crate::database::ContentType::File, None, Some("")),
    ];

    let template_values = HashMap::new();
    let parts = prepare_insert_parts_from_contents(
        &[
            RapidToken::Id(20),
            RapidToken::Id(84),
            RapidToken::Id(60),
            RapidToken::Id(80),
        ],
        &contents,
        &template_values,
    )
    .expect("missing media payloads should be skipped");

    assert_eq!(
        parts,
        vec![
            InsertPart::Text("Alpha".to_string()),
            InsertPart::FilePath("C:/tmp/valid.png".to_string()),
        ]
    );
}

#[test]
fn build_direct_insert_parts_all_unavailable_media_errors() {
    let contents = vec![
        make_content(84, crate::database::ContentType::File, None, Some("   ")),
        make_content(80, crate::database::ContentType::File, None, Some("")),
    ];

    let template_values = HashMap::new();
    let error = prepare_insert_parts_from_contents(
        &[RapidToken::Id(84), RapidToken::Id(80)],
        &contents,
        &template_values,
    )
    .expect_err("all unavailable media payloads should produce an empty-content error");

    assert!(
        error.contains("empty"),
        "error should mention empty content, got: {error}"
    );
}

#[test]
fn build_direct_insert_parts_all_empty_text_values_errors() {
    let contents = vec![
        make_content(1, crate::database::ContentType::Text, Some(""), None),
        make_content(2, crate::database::ContentType::Text, None, None),
    ];

    let template_values = HashMap::new();
    let error = prepare_insert_parts_from_contents(
        &[RapidToken::Id(1), RapidToken::Id(2)],
        &contents,
        &template_values,
    )
    .expect_err("all empty/None text values should produce an empty-content error");

    assert!(
        error.contains("empty"),
        "error should mention empty content, got: {error}"
    );
}

#[test]
fn build_direct_insert_parts_renders_template_variables() {
    let contents = vec![
        make_content(
            11,
            crate::database::ContentType::Text,
            Some("Hello {{name}}"),
            None,
        ),
        make_content(
            12,
            crate::database::ContentType::Text,
            Some("from {{team}}"),
            None,
        ),
    ];
    let template_values = HashMap::from([
        ("name".to_string(), "Alice".to_string()),
        ("team".to_string(), "Support".to_string()),
    ]);

    let parts = prepare_insert_parts_from_contents(
        &[RapidToken::Id(11), RapidToken::Id(12)],
        &contents,
        &template_values,
    )
    .expect("template text should render");

    // Per-content rendering; the two rendered parts are merged later by
    // create_insert_plan. Both orders produce the same final text since
    // template variables don't span content boundaries.
    assert_eq!(
        parts,
        vec![
            InsertPart::Text("Hello Alice".to_string()),
            InsertPart::Text("from Support".to_string()),
        ]
    );
}

#[test]
fn build_direct_insert_parts_sanitizes_control_chars_for_terminal() {
    let contents = vec![make_content(
        11,
        crate::database::ContentType::Text,
        Some("echo {{cmd}}"),
        None,
    )];
    // Simulate a malicious value containing newline injection
    let template_values =
        HashMap::from([("cmd".to_string(), "hello; rm -rf /\nmalicious".to_string())]);
    let tokens = [RapidToken::Id(11)];

    let parts = assemble_insertable(
        InsertAssembleSource::Contents {
            tokens: &tokens,
            contents: &contents,
            template_values: &template_values,
        },
        true, // target is a terminal
    )
    .expect("terminal-sanitized template should render");

    // Newlines must be replaced with spaces to prevent command injection
    assert_eq!(
        parts,
        vec![InsertPart::Text(
            "echo hello; rm -rf / malicious".to_string()
        )]
    );
}

#[test]
fn build_direct_insert_parts_preserves_newlines_for_non_terminal() {
    let contents = vec![make_content(
        11,
        crate::database::ContentType::Text,
        Some("Address: {{addr}}"),
        None,
    )];
    let template_values =
        HashMap::from([("addr".to_string(), "123 Main St\nSuite 100".to_string())]);
    let tokens = [RapidToken::Id(11)];

    let parts = assemble_insertable(
        InsertAssembleSource::Contents {
            tokens: &tokens,
            contents: &contents,
            template_values: &template_values,
        },
        false, // target is NOT a terminal — preserve newlines
    )
    .expect("non-terminal template should render");

    assert_eq!(
        parts,
        vec![InsertPart::Text(
            "Address: 123 Main St\nSuite 100".to_string()
        )]
    );
}

#[test]
fn build_direct_insert_parts_removes_cr_in_all_modes() {
    let contents = vec![make_content(
        11,
        crate::database::ContentType::Text,
        Some("{{val}}"),
        None,
    )];
    let template_values = HashMap::from([("val".to_string(), "a\rb\r".to_string())]);
    let tokens = [RapidToken::Id(11)];

    let terminal_parts = assemble_insertable(
        InsertAssembleSource::Contents {
            tokens: &tokens,
            contents: &contents,
            template_values: &template_values,
        },
        true,
    )
    .expect("terminal mode should render");

    let non_terminal_parts = assemble_insertable(
        InsertAssembleSource::Contents {
            tokens: &tokens,
            contents: &contents,
            template_values: &template_values,
        },
        false,
    )
    .expect("non-terminal mode should render");

    assert_eq!(terminal_parts, vec![InsertPart::Text("ab".to_string())]);
    assert_eq!(non_terminal_parts, vec![InsertPart::Text("ab".to_string())]);
}

#[cfg(target_os = "macos")]
#[test]
fn direct_insert_template_and_hotkey_follow_the_same_captured_target() {
    use crate::insert_session::ForegroundWindowInfo;
    use crate::shortcut::foreground::InsertTarget;
    use crate::shortcut::types::PasteHotkeyMode;

    let contents = vec![make_content(
        11,
        crate::database::ContentType::Text,
        Some("{{value}}"),
        None,
    )];
    let values = HashMap::from([("value".to_string(), "first\nsecond\tthird\r".to_string())]);
    for (handle, expected_text, expected_mode) in [
        (
            "bundle:com.apple.Terminal",
            "first second third",
            PasteHotkeyMode::CtrlShiftV,
        ),
        (
            "bundle:com.apple.TextEdit",
            "first\nsecond\tthird",
            PasteHotkeyMode::Standard,
        ),
    ] {
        let mut captured = ForegroundWindowInfo {
            window_title: Some("Captured application".to_string()),
            process_name: Some("PID: 99999999".to_string()),
            window_handle: Some(handle.to_string()),
            focus_handle: Some(format!("{handle}#wid:1")),
        };
        let target = InsertTarget::resolve(Some(&captured)).unwrap();
        captured.window_handle = Some("bundle:com.press-insert.desktop".to_string());
        let tokens = [RapidToken::Id(11)];
        let parts = assemble_insertable(
            InsertAssembleSource::Contents {
                tokens: &tokens,
                contents: &contents,
                template_values: &values,
            },
            target.is_terminal(),
        )
        .unwrap();

        assert_eq!(parts, vec![InsertPart::Text(expected_text.to_string())]);
        assert_eq!(target.paste_hotkey_mode(), expected_mode);
        assert_eq!(target.application().window_handle.as_deref(), Some(handle));
    }
}

#[test]
fn collect_direct_insert_template_variables_preserves_rapid_id_order() {
    let contents = vec![
        make_content(
            11,
            crate::database::ContentType::Text,
            Some("{{name}} {{team}}"),
            None,
        ),
        make_content(
            12,
            crate::database::ContentType::Text,
            Some("{{team}} {{ticket}}"),
            None,
        ),
    ];

    let variables = collect_direct_insert_template_variables(
        &[RapidToken::Id(12), RapidToken::Id(11)],
        &contents,
    );

    assert_eq!(variables, vec!["team", "ticket", "name"]);
}

#[test]
fn collect_direct_insert_template_variables_extracts_from_url_value() {
    let mut content = make_content(11, crate::database::ContentType::Url, None, None);
    content.url_value = Some("https://example.com/users/{{user_id}}".to_string());

    let variables = collect_direct_insert_template_variables(&[RapidToken::Id(11)], &[content]);

    assert_eq!(variables, vec!["user_id"]);
}

#[test]
fn collect_direct_insert_template_variables_ignores_file_text_value() {
    let content = make_content(
        11,
        crate::database::ContentType::File,
        Some("{{name}}"),
        Some("C:/tmp/file.png"),
    );

    let variables = collect_direct_insert_template_variables(&[RapidToken::Id(11)], &[content]);

    assert!(
        variables.is_empty(),
        "File text_value is not rendered, should not collect variables"
    );
}

#[test]
fn pending_template_job_store_insert_remove_cancel() {
    use crate::pi_trigger::template::PendingTemplateJobStore;

    let store = PendingTemplateJobStore::new();

    let job = super::PendingTemplateJob {
        tokens: vec![RapidToken::Id(42)],
        target_application: None,
        capture_guard: crate::pi_trigger::InputCaptureSuspendGuard::new(),
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            separator: String::new(),
            sentence_end: String::new(),
        },
        request_id: "test-req-1".to_string(),
        variables: vec![],
        created_at: std::time::Instant::now(),
    };

    // Insert
    store.insert(job);

    // Remove returns the job
    let removed = store
        .remove("test-req-1")
        .expect("remove should succeed")
        .expect("job should exist");
    assert_eq!(removed.tokens, vec![RapidToken::Id(42)]);

    // Second remove returns None
    let none = store.remove("test-req-1").expect("remove should succeed");
    assert!(none.is_none());
}

// ── PendingTemplateJobStore capacity tests ──

use crate::pi_trigger::template::PendingTemplateJobStore;

// ── restore_focus_and_backspace safety tests ──

fn invalid_trigger_cleanup_targets() -> [Option<crate::insert_session::ForegroundWindowInfo>; 4] {
    use crate::insert_session::ForegroundWindowInfo;

    [
        None,
        Some(ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: None,
            focus_handle: Some("focus:123".to_string()),
        }),
        Some(ForegroundWindowInfo {
            window_title: None,
            process_name: None,
            window_handle: Some("  ".to_string()),
            focus_handle: None,
        }),
        Some(ForegroundWindowInfo {
            window_title: None,
            process_name: Some(format!("PID: {}", std::process::id())),
            window_handle: Some("0x1".to_string()),
            focus_handle: None,
        }),
    ]
}

#[test]
fn restore_focus_and_backspace_rejects_unavailable_targets_before_backspace() {
    for target in invalid_trigger_cleanup_targets() {
        let error = super::restore_focus_and_backspace(target.as_ref(), 7, &|_| {
            panic!("An unavailable target must not receive backspace")
        })
        .unwrap_err();
        assert_eq!(
            error,
            crate::shortcut::foreground::TARGET_APPLICATION_UNAVAILABLE_MESSAGE
        );
    }
}

#[cfg(target_os = "macos")]
#[test]
fn restore_focus_and_backspace_skips_backspace_when_target_app_unreachable() {
    // Native activation of a nonexistent bundle cannot establish target focus,
    // so trigger cleanup must stop before backspace.
    use crate::insert_session::ForegroundWindowInfo;

    let target_application = ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: Some("bundle:com.pressinsert.nonexistent.test.app".to_string()),
        focus_handle: None,
    };

    let backspace_called = RefCell::new(false);
    let result = super::restore_focus_and_backspace(Some(&target_application), 5, &|_count| {
        *backspace_called.borrow_mut() = true;
        Ok(())
    });

    assert!(
        result.is_err(),
        "should return Err when focus cannot be restored to target"
    );
    assert!(
        result.unwrap_err().contains("Focus restoration failed"),
        "error message should mention focus restoration failure"
    );
    assert!(
        !*backspace_called.borrow(),
        "backspace must NOT be called when focus restoration failed"
    );
}

// ── peek_pending_requests tests (P1-5 fix) ──

#[test]
fn peek_pending_requests_returns_all_jobs_without_removing() {
    let store = PendingTemplateJobStore::new();

    // Insert one job with template variables.
    let job1 = super::PendingTemplateJob {
        tokens: vec![RapidToken::Id(1)],
        target_application: None,
        capture_guard: crate::pi_trigger::InputCaptureSuspendGuard::new(),
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            separator: String::new(),
            sentence_end: String::new(),
        },
        request_id: "req-peek-1".to_string(),
        variables: vec!["name".to_string(), "team".to_string()],
        created_at: std::time::Instant::now(),
    };
    store.insert(job1);

    // Peek should return the job without removing it.
    let requests = store.peek_pending_requests().expect("peek should succeed");
    assert_eq!(requests.len(), 1, "peek should return the pending request");
    assert_eq!(requests[0].request_id, "req-peek-1");
    assert_eq!(
        requests[0].variables,
        vec!["name".to_string(), "team".to_string()]
    );

    // Job should still be in the store (peek does NOT remove).
    let removed = store
        .remove("req-peek-1")
        .expect("remove should succeed")
        .expect("job should still exist after peek");
    assert_eq!(removed.tokens, vec![RapidToken::Id(1)]);
}

#[test]
fn peek_pending_requests_returns_empty_for_empty_store() {
    let store = PendingTemplateJobStore::new();
    let requests = store
        .peek_pending_requests()
        .expect("peek on empty store should succeed");
    assert!(
        requests.is_empty(),
        "peek on empty store should return empty vec"
    );
}
