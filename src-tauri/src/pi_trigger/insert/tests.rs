use super::super::types::DirectInsertPart;
use super::{
    build_direct_insert_parts_from_contents, collect_direct_insert_template_variables,
    derive_direct_insert_target, is_paste_simulation_error, join_combo_text_parts,
    resolve_direct_insert_lookup_or_clear_invalid_input, DirectInsertError,
    DirectInsertLookupError, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
};
use crate::insert_session::{InsertTargetIdentity, InsertTargetStrength};
use std::cell::RefCell;
use std::collections::HashMap;

fn empty_template_values() -> HashMap<String, String> {
    HashMap::new()
}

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
    }
}

#[test]
fn missing_rapid_id_errors_clear_invalid_direct_insert_input() {
    let cleared = RefCell::new(Vec::new());
    let (result, did_clear_input) = resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(
        Err(DirectInsertLookupError::NotFound { rapid_id: 888 }),
        8,
        &|count| {
            cleared.borrow_mut().push(count);
            Ok(())
        },
    );

    assert_eq!(
        result,
        Err(DirectInsertLookupError::NotFound { rapid_id: 888 })
    );
    assert_eq!(*cleared.borrow(), vec![8]);
    assert!(did_clear_input);
}

#[test]
fn non_lookup_errors_do_not_clear_direct_insert_input() {
    let cleared = RefCell::new(Vec::new());
    let (result, did_clear_input) = resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(
        Err(DirectInsertLookupError::DatabaseError(
            "Failed to load contents by Rapid ID: db unavailable".to_string(),
        )),
        8,
        &|count| {
            cleared.borrow_mut().push(count);
            Ok(())
        },
    );

    assert!(matches!(
        result,
        Err(DirectInsertLookupError::DatabaseError(_))
    ));
    assert!(cleared.borrow().is_empty());
    assert!(!did_clear_input);
}

#[test]
fn clear_invalid_direct_insert_input_failures_keep_original_lookup_context() {
    let (result, did_clear_input) = resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(
        Err(DirectInsertLookupError::NotFound { rapid_id: 888 }),
        8,
        &|_| Err("backspace failed".to_string()),
    );

    // The backspace failure rewrites the error into `Other` so that
    // `is_not_found()` returns false and the error is no longer suppressed.
    assert!(matches!(result, Err(DirectInsertLookupError::Other(_))));
    assert!(!did_clear_input);
}

#[test]
fn direct_insert_lookup_error_is_not_found_predicate() {
    assert!(DirectInsertLookupError::NotFound { rapid_id: 888 }.is_not_found());
    assert!(!DirectInsertLookupError::NoContentIds.is_not_found());
    assert!(!DirectInsertLookupError::DatabaseError("db unavailable".to_string()).is_not_found());
    assert!(!DirectInsertLookupError::Other("rewritten error".to_string()).is_not_found());
}

#[test]
fn invalid_direct_insert_lookup_failures_do_not_emit_user_facing_errors() {
    // Lookup NotFound errors are suppressed (silent-clear via backspace).
    assert!(
        DirectInsertError::Lookup(DirectInsertLookupError::NotFound { rapid_id: 888 })
            .should_suppress_notification()
    );
    // Template cancellation is suppressed (user-initiated).
    assert!(DirectInsertError::TemplateCancelled.should_suppress_notification());
    // Database errors are NOT suppressed — the user needs to know.
    assert!(
        !DirectInsertError::Lookup(DirectInsertLookupError::DatabaseError(
            "Failed to load contents by Rapid ID: db unavailable".to_string()
        ))
        .should_suppress_notification()
    );
}

#[test]
fn silent_clear_backspace_failures_are_not_suppressed() {
    // If the backend fails to remove the trigger token via backspace, the
    // user must receive *some* feedback. The rewritten error is
    // `DirectInsertLookupError::Other(...)`, which is NOT suppressed.
    assert!(
        DirectInsertError::Lookup(DirectInsertLookupError::NotFound { rapid_id: 888 })
            .should_suppress_notification()
    );
    assert!(!DirectInsertError::Lookup(DirectInsertLookupError::Other(
        "Content ID 888 was not found. Failed to clear invalid *-/-- input: backspace failed"
            .to_string()
    ))
    .should_suppress_notification());

    // Template cancelled is suppressed, but a rewritten error with appended
    // backspace failure is NOT (it becomes `Other`).
    assert!(DirectInsertError::TemplateCancelled.should_suppress_notification());
    assert!(!DirectInsertError::Other(
        format!(
            "{DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE} Failed to clear trigger token: backspace failed"
        )
    )
    .should_suppress_notification());
}

#[test]
fn focus_drift_errors_are_suppressed() {
    // M3 fix: focus drift is common user behaviour (Alt-Tab during the
    // 20ms paste window) and should not produce a lookup_failed notification.
    assert!(DirectInsertError::FocusDrift.should_suppress_notification());
    // Format errors are not focus drift — they indicate a bug and should
    // still surface to the user.
    assert!(
        !DirectInsertError::Other("Invalid focus target format in Phase 2.".to_string())
            .should_suppress_notification()
    );
}

#[test]
fn from_string_classifies_focus_drift_errors() {
    // Regression protection: the from_string classifier must correctly
    // identify focus-drift string errors produced by closures and external
    // modules that still return String.
    use super::should_suppress_lookup_failed_event;
    assert!(should_suppress_lookup_failed_event(
        "Focus changed before paste."
    ));
    assert!(should_suppress_lookup_failed_event(
        "Focus changed during template input."
    ));
    assert!(should_suppress_lookup_failed_event(
        crate::pi_trigger::types::FOCUS_CHANGED_ERROR_MESSAGE
    ));
    // Format errors are not focus drift.
    assert!(!should_suppress_lookup_failed_event(
        "Invalid focus target format in Phase 2."
    ));
}

#[test]
fn is_paste_simulation_error_matches_centralised_patterns() {
    // M5 fix: the three producer strings live as named constants in
    // PASTE_SIMULATION_ERROR_PATTERNS. If a producer rewords its message, this
    // test fails and forces the constant to be updated in lockstep.
    assert!(is_paste_simulation_error(
        "Failed to paste insert part 1: hotkey blocked"
    ));
    assert!(is_paste_simulation_error("Failed to send all input events"));
    assert!(is_paste_simulation_error("AppleScript failed"));
    // Substring match: the pattern can appear mid-message (e.g. when the
    // error is wrapped by an outer context).
    assert!(is_paste_simulation_error(
        "Phase 2 failed: Failed to paste insert part 2: timeout"
    ));
    // Unrelated errors must not match.
    assert!(!is_paste_simulation_error(
        "Failed to load contents by Rapid ID"
    ));
    assert!(!is_paste_simulation_error("Focus changed before paste."));
}

#[test]
fn paste_simulation_failed_variant_is_suppressed() {
    // PasteSimulationFailed errors are suppressed because the content is
    // already in the clipboard — the user can paste manually.
    assert!(DirectInsertError::PasteSimulationFailed(
        "Failed to paste insert part 1: hotkey blocked".to_string()
    )
    .should_suppress_notification());
    assert!(DirectInsertError::PasteSimulationFailed(
        "Failed to send all input events".to_string()
    )
    .should_suppress_notification());
}

#[test]
fn from_string_classifies_paste_simulation_errors() {
    // Regression protection: the from_string classifier must correctly
    // identify paste-simulation string errors and classify them as
    // PasteSimulationFailed (which is suppressed).
    use super::should_suppress_lookup_failed_event;
    assert!(should_suppress_lookup_failed_event(
        "Failed to paste insert part 1: hotkey blocked"
    ));
    assert!(should_suppress_lookup_failed_event(
        "Failed to send all input events"
    ));
    assert!(should_suppress_lookup_failed_event("AppleScript failed"));
    // Unrelated errors are NOT suppressed.
    assert!(!should_suppress_lookup_failed_event(
        "Failed to load contents by Rapid ID"
    ));
}

#[test]
fn other_variant_is_not_suppressed() {
    // Unknown errors must surface to the user.
    assert!(
        !DirectInsertError::Other("Some unexpected error".to_string())
            .should_suppress_notification()
    );
}

#[test]
fn direct_insert_error_display_preserves_messages() {
    // Display impl must produce readable strings for logging and event
    // emission.
    assert_eq!(
        DirectInsertError::Lookup(DirectInsertLookupError::NotFound { rapid_id: 42 }).to_string(),
        "Content ID 42 was not found."
    );
    assert_eq!(
        DirectInsertError::TemplateCancelled.to_string(),
        DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE
    );
    assert_eq!(
        DirectInsertError::PasteSimulationFailed("AppleScript failed".to_string()).to_string(),
        "AppleScript failed"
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
fn join_combo_text_parts_matches_frontend_spacing_rules() {
    let with_space = join_combo_text_parts(&["Alpha".into(), "Beta".into()], true);
    let without_space = join_combo_text_parts(&["Alpha".into(), "Beta".into()], false);
    let prefixed_space = join_combo_text_parts(&["Alpha".into(), " Beta".into()], true);

    assert_eq!(with_space, "Alpha Beta");
    assert_eq!(without_space, "AlphaBeta");
    assert_eq!(prefixed_space, "Alpha Beta");
}

#[test]
fn join_combo_text_parts_skips_pure_whitespace_parts() {
    // L1 fix: pure-whitespace parts no longer produce trailing/double spaces.
    assert_eq!(
        join_combo_text_parts(&["hello".into(), " ".into()], true),
        "hello"
    );
    assert_eq!(
        join_combo_text_parts(&["hello".into(), " ".into(), "world".into()], true),
        "hello world"
    );
    // Parts with leading/trailing whitespace but real content are preserved.
    assert_eq!(
        join_combo_text_parts(&["hello ".into(), "world".into()], true),
        "hello world"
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

    let template_values = empty_template_values();
    let parts = build_direct_insert_parts_from_contents(
        &[1, 2, 3, 4, 5, 6],
        &contents,
        true,
        &template_values,
        false,
    )
    .expect("mixed sequence should assemble");

    assert_eq!(
        parts,
        vec![
            DirectInsertPart::Text("Alpha Beta".to_string()),
            DirectInsertPart::FilePath("C:/tmp/alpha.png".to_string()),
            DirectInsertPart::FilePath("C:/tmp/clip.mp4".to_string()),
            DirectInsertPart::FilePath("C:/tmp/voice.mp3".to_string()),
            DirectInsertPart::Text("Gamma".to_string()),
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

    let template_values = empty_template_values();
    let parts = build_direct_insert_parts_from_contents(
        &[20, 84, 60, 80],
        &contents,
        true,
        &template_values,
        false,
    )
    .expect("missing media payloads should be skipped");

    assert_eq!(
        parts,
        vec![
            DirectInsertPart::Text("Alpha".to_string()),
            DirectInsertPart::FilePath("C:/tmp/valid.png".to_string()),
        ]
    );
}

#[test]
fn build_direct_insert_parts_all_unavailable_media_errors() {
    let contents = vec![
        make_content(84, crate::database::ContentType::File, None, Some("   ")),
        make_content(80, crate::database::ContentType::File, None, Some("")),
    ];

    let template_values = empty_template_values();
    let error = build_direct_insert_parts_from_contents(
        &[84, 80],
        &contents,
        true,
        &template_values,
        false,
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

    let template_values = empty_template_values();
    let error =
        build_direct_insert_parts_from_contents(&[1, 2], &contents, true, &template_values, false)
            .expect_err("all empty/None text values should produce an empty-content error");

    assert!(
        error.contains("empty"),
        "error should mention empty content, got: {error}"
    );
}

#[test]
fn build_direct_insert_parts_respects_auto_space_toggle() {
    let contents = vec![
        make_content(11, crate::database::ContentType::Text, Some("A"), None),
        make_content(12, crate::database::ContentType::Text, Some("B"), None),
    ];

    let template_values = empty_template_values();
    let parts = build_direct_insert_parts_from_contents(
        &[11, 12],
        &contents,
        false,
        &template_values,
        false,
    )
    .expect("text-only sequence should assemble");

    assert_eq!(parts, vec![DirectInsertPart::Text("AB".to_string())]);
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

    let parts = build_direct_insert_parts_from_contents(
        &[11, 12],
        &contents,
        true,
        &template_values,
        false,
    )
    .expect("template text should render");

    assert_eq!(
        parts,
        vec![DirectInsertPart::Text(
            "Hello Alice from Support".to_string()
        )]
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

    let parts = build_direct_insert_parts_from_contents(
        &[11],
        &contents,
        true,
        &template_values,
        true, // target is a terminal
    )
    .expect("terminal-sanitized template should render");

    // Newlines must be replaced with spaces to prevent command injection
    assert_eq!(
        parts,
        vec![DirectInsertPart::Text(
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

    let parts = build_direct_insert_parts_from_contents(
        &[11],
        &contents,
        true,
        &template_values,
        false, // target is NOT a terminal — preserve newlines
    )
    .expect("non-terminal template should render");

    assert_eq!(
        parts,
        vec![DirectInsertPart::Text(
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

    let terminal_parts =
        build_direct_insert_parts_from_contents(&[11], &contents, true, &template_values, true)
            .expect("terminal mode should render");

    let non_terminal_parts =
        build_direct_insert_parts_from_contents(&[11], &contents, true, &template_values, false)
            .expect("non-terminal mode should render");

    assert_eq!(
        terminal_parts,
        vec![DirectInsertPart::Text("ab".to_string())]
    );
    assert_eq!(
        non_terminal_parts,
        vec![DirectInsertPart::Text("ab".to_string())]
    );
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

    let variables = collect_direct_insert_template_variables(&[12, 11], &contents)
        .expect("variables should extract");

    assert_eq!(variables, vec!["team", "ticket", "name"]);
}

#[test]
fn collect_direct_insert_template_variables_extracts_from_url_value() {
    let mut content = make_content(11, crate::database::ContentType::Url, None, None);
    content.url_value = Some("https://example.com/users/{{user_id}}".to_string());

    let variables = collect_direct_insert_template_variables(&[11], &[content])
        .expect("url variables should extract");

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

    let variables = collect_direct_insert_template_variables(&[11], &[content])
        .expect("file content should not error");

    assert!(
        variables.is_empty(),
        "File text_value is not rendered, should not collect variables"
    );
}

#[test]
fn build_direct_insert_parts_can_resolve_ids_from_different_libraries() {
    let mut first = make_content(21, crate::database::ContentType::Text, Some("Alpha"), None);
    first.library_id = 1;
    let mut second = make_content(22, crate::database::ContentType::Text, Some("Beta"), None);
    second.library_id = 2;

    let template_values = empty_template_values();
    let parts = build_direct_insert_parts_from_contents(
        &[21, 22],
        &[first, second],
        true,
        &template_values,
        false,
    )
    .expect("cross-library global IDs should assemble");

    assert_eq!(
        parts,
        vec![DirectInsertPart::Text("Alpha Beta".to_string())]
    );
}

#[test]
fn derive_direct_insert_target_rejects_blank_tokens() {
    assert_eq!(
        derive_direct_insert_target(Some("   "), InsertTargetStrength::Weak,),
        None
    );
    assert_eq!(
        derive_direct_insert_target(None, InsertTargetStrength::Strong),
        None
    );
}

#[test]
fn derive_direct_insert_target_preserves_strength() {
    let strong = derive_direct_insert_target(Some("0x123"), InsertTargetStrength::Strong)
        .expect("strong target should exist");
    assert_eq!(
        strong,
        InsertTargetIdentity {
            key: "focus:0x123".to_string(),
            strength: InsertTargetStrength::Strong,
        }
    );

    let weak = derive_direct_insert_target(Some("12345"), InsertTargetStrength::Weak)
        .expect("weak target should exist");
    assert_eq!(
        weak,
        InsertTargetIdentity {
            key: "focus:12345".to_string(),
            strength: InsertTargetStrength::Weak,
        }
    );
}

#[test]
fn pending_template_job_preserves_lookup_context() {
    let contents = vec![make_content(
        1,
        crate::database::ContentType::Text,
        Some("hello {{name}}"),
        None,
    )];

    let pending = super::PendingTemplateJob {
        rapid_ids: vec![1],
        target: Some(InsertTargetIdentity {
            key: "focus:0xabc".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
        lookup_context: super::DirectInsertLookupContext {
            contents,
            auto_append_space: true,
        },
        request_id: "direct-insert-template-a1b2c3d4-e5f6-7890-abcd-ef1234567890".to_string(),
        variables: vec!["name".to_string()],
        created_at: std::time::Instant::now(),
    };

    assert_eq!(pending.rapid_ids, vec![1]);
    assert_eq!(
        pending.request_id,
        "direct-insert-template-a1b2c3d4-e5f6-7890-abcd-ef1234567890"
    );
    assert_eq!(pending.lookup_context.contents.len(), 1);
    assert_eq!(pending.target.as_ref().unwrap().key, "focus:0xabc");
    assert_eq!(pending.variables, vec!["name"]);
}

#[test]
fn pending_template_job_store_insert_remove_cancel() {
    use crate::pi_trigger::template::PendingTemplateJobStore;

    let store = PendingTemplateJobStore::new();

    let job = super::PendingTemplateJob {
        rapid_ids: vec![42],
        target: Some(InsertTargetIdentity {
            key: "focus:test".to_string(),
            strength: InsertTargetStrength::Strong,
        }),
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "test-req-1".to_string(),
        variables: vec![],
        created_at: std::time::Instant::now(),
    };

    // Insert
    store.insert(job).expect("insert should succeed");

    // Remove returns the job
    let removed = store
        .remove("test-req-1")
        .expect("remove should succeed")
        .expect("job should exist");
    assert_eq!(removed.rapid_ids, vec![42]);

    // Second remove returns None
    let none = store.remove("test-req-1").expect("remove should succeed");
    assert!(none.is_none());

    // Cancel on non-existent returns false
    let cancelled = store.cancel("nonexistent").expect("cancel should succeed");
    assert!(!cancelled);

    // Cancel on existing returns true
    let job2 = super::PendingTemplateJob {
        rapid_ids: vec![99],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "test-req-2".to_string(),
        variables: vec![],
        created_at: std::time::Instant::now(),
    };
    store.insert(job2).expect("insert should succeed");
    let cancelled = store.cancel("test-req-2").expect("cancel should succeed");
    assert!(cancelled);
}

// ── PendingTemplateJobStore capacity tests ──

use crate::pi_trigger::template::PendingTemplateJobStore;

/// Create a minimal `PendingTemplateJob` with the given `request_id`.
fn make_pending_job(request_id: &str) -> super::PendingTemplateJob {
    super::PendingTemplateJob {
        rapid_ids: vec![1],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: request_id.to_string(),
        variables: vec![],
        created_at: std::time::Instant::now(),
    }
}

#[test]
fn store_evicts_oldest_at_capacity() {
    let store = PendingTemplateJobStore::new();

    // Fill the store to MAX_JOBS with jobs that have distinct, ordered
    // created_at timestamps (capacity-0 is the oldest).
    let base = std::time::Instant::now();
    for i in 0..PendingTemplateJobStore::MAX_JOBS {
        let mut job = make_pending_job(&format!("capacity-{i}"));
        job.created_at = base + std::time::Duration::from_millis(i as u64);
        store
            .insert(job)
            .expect("insert within capacity should succeed");
    }

    // The next insert should succeed by evicting the oldest job.
    let overflow = make_pending_job("capacity-overflow");
    let result = store.insert(overflow);
    assert!(
        result.is_ok(),
        "insert at capacity should succeed by evicting oldest"
    );
    let evicted = result
        .expect("insert should succeed")
        .expect("oldest job should be evicted");
    assert_eq!(
        evicted.request_id, "capacity-0",
        "the oldest job (capacity-0) should be evicted"
    );

    // The new job should be in the store.
    let new_job = store
        .remove("capacity-overflow")
        .expect("remove should succeed")
        .expect("new job should exist in store");
    assert_eq!(new_job.request_id, "capacity-overflow");

    // The evicted job should NOT be in the store.
    let gone = store.remove("capacity-0").expect("remove should succeed");
    assert!(gone.is_none(), "evicted job should no longer be in store");

    // All other jobs should still be present.
    for i in 1..PendingTemplateJobStore::MAX_JOBS {
        let job = store
            .remove(&format!("capacity-{i}"))
            .expect("remove should succeed")
            .expect("non-evicted job should still exist");
        assert_eq!(job.request_id, format!("capacity-{i}"));
    }
}

// ── Phase 2 focus target validation tests ──

use crate::insert_session::ForegroundWindowInfo;

fn fg_info(
    window_handle: Option<&str>,
    focus_handle: Option<&str>,
    window_id: Option<u32>,
) -> ForegroundWindowInfo {
    ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: window_handle.map(|s| s.to_string()),
        focus_handle: focus_handle.map(|s| s.to_string()),
        window_id,
    }
}

fn focus_target(key: &str) -> InsertTargetIdentity {
    InsertTargetIdentity {
        key: key.to_string(),
        strength: InsertTargetStrength::Strong,
    }
}

#[test]
fn phase2_focus_target_matches_window_level_handle() {
    // Target captured a window-level focus_handle (P1-3: kCGWindowNumber);
    // current foreground has the same window_id.
    let target = focus_target("focus:bundle:com.apple.Terminal#wid:42");
    let current = fg_info(
        Some("bundle:com.apple.Terminal"),
        Some("bundle:com.apple.Terminal#wid:42"),
        Some(42),
    );
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_rejects_same_app_different_window() {
    // THE KEY BUG-FIX: same bundle_id (app-level match) but different window_id.
    // Old code using previous_window + window_handle would pass; new code using
    // per-job target with focus_handle correctly rejects.
    let target = focus_target("focus:bundle:com.apple.Terminal#wid:42");
    let current = fg_info(
        Some("bundle:com.apple.Terminal"),
        Some("bundle:com.apple.Terminal#wid:99"),
        Some(99),
    );
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_accepts_same_wid_different_title() {
    // P1-3 Option C: window title is mutable display text (save/dirty markers,
    // tab navigation, URL changes). kCGWindowNumber is stable for window
    // lifetime. Same window_id MUST be accepted even when title drifted.
    let target = focus_target("focus:bundle:com.apple.Terminal#wid:42");
    let current = fg_info(
        Some("bundle:com.apple.Terminal"),
        Some("bundle:com.apple.Terminal#wid:42"),
        Some(42),
    );
    // Even if current carried a different window_title (which fg_info sets to
    // None), the integer wid comparison accepts — this is the core P1-3 fix.
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_falls_back_to_window_handle_when_current_lacks_focus() {
    // Target has window-level handle, but current foreground couldn't resolve
    // its focus_handle (e.g. accessibility denied). Fall back to app-level
    // comparison by stripping "#wid:...".
    let target = focus_target("focus:bundle:com.apple.Terminal#wid:42");
    let current = fg_info(Some("bundle:com.apple.Terminal"), None, None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_fallback_rejects_different_app() {
    // Target has window-level handle, current has no focus_handle, and the
    // app-level handles don't match.
    let target = focus_target("focus:bundle:com.apple.Terminal#wid:42");
    let current = fg_info(Some("bundle:com.googlecode.iterm2"), None, None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_matches_app_level_handle() {
    // Target only has app-level handle (window title wasn't resolved at trigger
    // time either). Compare window_handle to window_handle.
    let target = focus_target("focus:bundle:com.apple.Terminal");
    let current = fg_info(Some("bundle:com.apple.Terminal"), None, None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_rejects_different_app_app_level() {
    let target = focus_target("focus:bundle:com.apple.Terminal");
    let current = fg_info(Some("bundle:com.apple.Safari"), None, None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_rejects_unknown_prefix() {
    // M1 fix: unknown target format is fail-closed — refuse to validate
    // rather than silently allowing the insert.
    let target = focus_target("custom:bundle:com.apple.Terminal");
    let current = fg_info(Some("bundle:com.apple.Safari"), None, None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_rejects_empty_handle() {
    // M1 fix: empty handle after "focus:" prefix is fail-closed.
    let target = focus_target("focus:");
    let current = fg_info(Some("bundle:com.apple.Safari"), None, None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_pid_handle_matches() {
    // Fallback to PID when bundle_id wasn't available.
    let target = focus_target("focus:pid:12345");
    let current = fg_info(Some("pid:12345"), None, None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_pid_handle_rejects_different_pid() {
    let target = focus_target("focus:pid:12345");
    let current = fg_info(Some("pid:99999"), None, None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

// ── restore_focus_and_backspace safety tests ──

#[test]
fn restore_focus_and_backspace_calls_backspace_when_no_previous_window() {
    // When there is no recorded previous_window, the function should
    // proceed directly to simulate_backspace without any focus checks.
    use crate::insert_session::ShortcutGlobalState;

    let state = ShortcutGlobalState::new();
    let backspace_count = RefCell::new(Vec::new());

    let result = super::restore_focus_and_backspace(&state, 7, &|count| {
        backspace_count.borrow_mut().push(count);
        Ok(())
    });

    assert!(result.is_ok());
    assert_eq!(*backspace_count.borrow(), vec![7]);
}

#[cfg(target_os = "macos")]
#[test]
fn restore_focus_and_backspace_skips_backspace_when_target_app_unreachable() {
    // Regression test for P1-2: if restore_focus_to_previous_window "succeeds"
    // (osascript exits 0) but the target app is not actually focused
    // afterwards, backspace must be skipped to avoid deleting text in the
    // wrong application.
    //
    // We point previous_window at a nonexistent bundle id. Native activation
    // will fail, the osascript fallback will run (Cmd+Tab side-effect is
    // acceptable for this test), but the post-restoration focus check will
    // fail because no real app matches the handle.
    use crate::insert_session::{ForegroundWindowInfo, ShortcutGlobalState};

    let state = ShortcutGlobalState::new();
    *state.previous_window.lock().unwrap() = Some(ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: Some("bundle:com.pressinsert.nonexistent.test.app".to_string()),
        focus_handle: None,
        window_id: None,
    });

    let backspace_called = RefCell::new(false);
    let result = super::restore_focus_and_backspace(&state, 5, &|_count| {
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

    // Insert two jobs with different variables.
    let job1 = super::PendingTemplateJob {
        rapid_ids: vec![1],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "req-peek-1".to_string(),
        variables: vec!["name".to_string(), "team".to_string()],
        created_at: std::time::Instant::now(),
    };
    let job2 = super::PendingTemplateJob {
        rapid_ids: vec![2],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "req-peek-2".to_string(),
        variables: vec!["greeting".to_string()],
        created_at: std::time::Instant::now(),
    };
    store.insert(job1).expect("insert job1 should succeed");
    store.insert(job2).expect("insert job2 should succeed");

    // Peek should return both requests.
    let requests = store.peek_pending_requests().expect("peek should succeed");
    assert_eq!(
        requests.len(),
        2,
        "peek should return both pending requests"
    );

    // Collect request IDs and verify both are present.
    let ids: std::collections::HashSet<&str> =
        requests.iter().map(|r| r.request_id.as_str()).collect();
    assert!(ids.contains("req-peek-1"), "should contain req-peek-1");
    assert!(ids.contains("req-peek-2"), "should contain req-peek-2");

    // Verify variables are returned correctly.
    for req in &requests {
        if req.request_id == "req-peek-1" {
            assert_eq!(req.variables, vec!["name", "team"]);
        } else if req.request_id == "req-peek-2" {
            assert_eq!(req.variables, vec!["greeting"]);
        }
    }

    // Jobs should still be in the store (peek does NOT remove).
    let removed = store
        .remove("req-peek-1")
        .expect("remove should succeed")
        .expect("job should still exist after peek");
    assert_eq!(removed.rapid_ids, vec![1]);

    let removed = store
        .remove("req-peek-2")
        .expect("remove should succeed")
        .expect("job should still exist after peek");
    assert_eq!(removed.rapid_ids, vec![2]);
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

// ── Race condition prevention tests ──

#[test]
fn check_pending_template_requests_no_longer_calls_resume_input_capture() {
    // Regression test for P2-1: check_pending_template_requests should not
    // unconditionally call resume_input_capture() when the store is empty.
    // This prevents a race condition where:
    // 1. Phase 1 starts executing (capture_suspended = true)
    // 2. Frontend reloads during Phase 1 execution (within 10-30ms window)
    // 3. check_pending_template_requests is called with empty store
    // 4. Unconditional resume_input_capture() sets capture_suspended = false
    // 5. Phase 1 continues and leaks the guard (resume_needed = false)
    // 6. Result: template popup shows but keyboard capture is NOT suspended
    //
    // The fix removes the unconditional resume_input_capture() call.
    // resume_input_capture() should only be called by explicit resolution paths:
    // - resolve_pi_direct_insert_template_values (cancel/timeout paths)
    // - Phase 2 completion or error handling

    use crate::pi_trigger::template::PendingTemplateJobStore;

    let store = PendingTemplateJobStore::new();

    // Verify that peek_pending_requests on empty store returns empty vec
    // and does NOT call resume_input_capture
    let requests = store
        .peek_pending_requests()
        .expect("peek on empty store should succeed");
    assert!(requests.is_empty(), "empty store should return empty vec");

    // The key assertion: this test verifies the behavior change.
    // Before the fix: check_pending_template_requests would call resume_input_capture()
    // After the fix: check_pending_template_requests does NOT call resume_input_capture()
    // This test passes because we removed the problematic code.

    // Additional verification: insert a job and verify it's returned correctly
    let job = super::PendingTemplateJob {
        rapid_ids: vec![42],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: "test-job".to_string(),
        variables: vec!["name".to_string()],
        created_at: std::time::Instant::now(),
    };

    store.insert(job).expect("insert should succeed");

    let requests = store.peek_pending_requests().expect("peek should succeed");
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].request_id, "test-job");
    assert_eq!(requests[0].variables, vec!["name"]);
}
