use super::super::types::DirectInsertPart;
use super::{
    build_direct_insert_parts_from_contents, collect_direct_insert_template_variables,
    derive_direct_insert_target, join_combo_text_parts,
    resolve_direct_insert_lookup_or_clear_invalid_input, should_suppress_lookup_failed_event,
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
    assert!(should_suppress_lookup_failed_event(
        "Content ID 888 was not found."
    ));
    assert!(should_suppress_lookup_failed_event(
        DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE
    ));
    assert!(!should_suppress_lookup_failed_event(
        "Failed to load contents by Rapid ID: db unavailable"
    ));
}

#[test]
fn silent_clear_backspace_failures_are_not_suppressed() {
    // If the backend fails to remove the trigger token via backspace, the
    // user must receive *some* feedback. The rewritten error message no longer
    // matches the suppression predicate, so lookup_failed is emitted and the
    // frontend plays the cancel sound.
    let content_id_error = "Content ID 888 was not found.";
    assert!(should_suppress_lookup_failed_event(content_id_error));
    let content_id_rewritten =
        format!("{content_id_error} Failed to clear invalid *-/=- input: backspace failed");
    assert!(!should_suppress_lookup_failed_event(&content_id_rewritten));

    let template_cancel_error = DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE;
    assert!(should_suppress_lookup_failed_event(template_cancel_error));
    let template_cancel_rewritten =
        format!("{template_cancel_error} Failed to clear trigger token: backspace failed");
    assert!(!should_suppress_lookup_failed_event(
        &template_cancel_rewritten
    ));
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

// ── PendingTemplateJobStore TTL & capacity tests ──

use crate::pi_trigger::template::PendingTemplateJobStore;
use std::time::{Duration, Instant};

/// Create a minimal `PendingTemplateJob` with the given `request_id` and
/// `created_at` timestamp.
fn make_pending_job(request_id: &str, created_at: Instant) -> super::PendingTemplateJob {
    super::PendingTemplateJob {
        rapid_ids: vec![1],
        target: None,
        lookup_context: super::DirectInsertLookupContext {
            contents: vec![],
            auto_append_space: false,
        },
        request_id: request_id.to_string(),
        variables: vec![],
        created_at,
    }
}

/// Helper: an `Instant` that is definitely older than the TTL (301 s > 300 s).
///
/// Uses `checked_sub` to avoid underflow panic on systems that were just
/// booted; if the subtraction would underflow, falls back to a 1 ms-old
/// instant and the test is skipped.
fn expired_instant() -> Option<Instant> {
    Instant::now().checked_sub(Duration::from_secs(301))
}

#[test]
fn store_evicts_expired_jobs_on_insert() {
    let store = PendingTemplateJobStore::new();

    let Some(expired) = expired_instant() else {
        eprintln!("Skipping: system uptime < 301 s, cannot create expired Instant");
        return;
    };

    // Insert a fresh job and an expired job. The expired job survives this
    // insert because eviction runs *before* insertion, not after.
    let fresh = make_pending_job("fresh-1", Instant::now());
    store.insert(fresh).expect("fresh insert should succeed");

    let stale = make_pending_job("stale-1", expired);
    store.insert(stale).expect("stale insert should succeed");

    // Inserting a new job should evict the expired one but keep the fresh one.
    let trigger = make_pending_job("trigger-1", Instant::now());
    store
        .insert(trigger)
        .expect("trigger insert should succeed");

    // The stale job should have been evicted — remove returns None.
    let removed = store.remove("stale-1").expect("remove should succeed");
    assert!(
        removed.is_none(),
        "expired job should have been evicted on insert"
    );

    // The fresh job should still be present.
    let removed = store.remove("fresh-1").expect("remove should succeed");
    assert!(
        removed.is_some(),
        "fresh job should still be present after eviction sweep"
    );
}

#[test]
fn store_remove_returns_none_for_expired_job() {
    let store = PendingTemplateJobStore::new();

    let Some(expired) = expired_instant() else {
        eprintln!("Skipping: system uptime < 301 s, cannot create expired Instant");
        return;
    };

    // Insert an already-expired job (simulating a job that has aged past TTL
    // without any new insert triggering eviction).
    let stale = make_pending_job("stale-2", expired);
    store.insert(stale).expect("insert should succeed");

    // remove should treat it as expired → None.
    let removed = store.remove("stale-2").expect("remove should succeed");
    assert!(
        removed.is_none(),
        "remove should return None for an expired job"
    );
}

#[test]
fn store_rejects_insert_at_capacity() {
    let store = PendingTemplateJobStore::new();
    let now = Instant::now();

    // Fill the store to MAX_JOBS.
    for i in 0..PendingTemplateJobStore::MAX_JOBS {
        let job = make_pending_job(&format!("capacity-{i}"), now);
        store
            .insert(job)
            .expect("insert within capacity should succeed");
    }

    // The next insert should fail.
    let overflow = make_pending_job("capacity-overflow", now);
    let result = store.insert(overflow);
    assert!(result.is_err(), "insert at capacity should return an error");
    let err_msg = result.unwrap_err();
    assert!(
        err_msg.contains("Too many pending template requests"),
        "error message should mention capacity, got: {err_msg}"
    );
}

#[test]
fn store_eviction_runs_before_capacity_check() {
    // Eviction must run BEFORE the capacity check, otherwise a store full of
    // expired jobs would reject new inserts even though space could be freed.
    //
    // We can't fill the store with expired jobs through insert() (each insert
    // evicts previous expired jobs first), so we test the invariant indirectly:
    // 1. Insert 1 expired job.
    // 2. Insert MAX_JOBS fresh jobs — the first fresh insert evicts the
    //    expired job, so all MAX_JOBS fit.
    // 3. Insert 1 more fresh job — should fail (at capacity).
    let store = PendingTemplateJobStore::new();
    let now = Instant::now();

    let Some(expired) = expired_instant() else {
        eprintln!("Skipping: system uptime < 301 s, cannot create expired Instant");
        return;
    };

    // Insert 1 expired job.
    store
        .insert(make_pending_job("expired-1", expired))
        .expect("insert should succeed");

    // Insert MAX_JOBS fresh jobs. The first insert evicts "expired-1".
    for i in 0..PendingTemplateJobStore::MAX_JOBS {
        store
            .insert(make_pending_job(&format!("fresh-{i}"), now))
            .expect("fresh insert should succeed");
    }

    // Store is now at capacity. Next insert should fail.
    let result = store.insert(make_pending_job("overflow", now));
    assert!(
        result.is_err(),
        "insert at capacity should fail even after prior eviction"
    );
}

#[test]
fn store_cleanup_expired_returns_count() {
    let store = PendingTemplateJobStore::new();
    let now = Instant::now();

    let Some(expired) = expired_instant() else {
        eprintln!("Skipping: system uptime < 301 s, cannot create expired Instant");
        return;
    };

    // Insert 1 fresh job first, then 1 expired job.
    // The expired job survives this insert because eviction only removes
    // jobs that were *already* in the store — the new job is added after
    // the eviction sweep.
    store
        .insert(make_pending_job("fresh-1", now))
        .expect("insert should succeed");
    store
        .insert(make_pending_job("exp-1", expired))
        .expect("insert should succeed");

    // cleanup_expired should evict the 1 expired job.
    let evicted = store.cleanup_expired().expect("cleanup should succeed");
    assert_eq!(evicted, 1, "cleanup_expired should report 1 evicted job");

    // Calling cleanup_expired again should return 0 (nothing left to evict).
    let evicted = store.cleanup_expired().expect("cleanup should succeed");
    assert_eq!(
        evicted, 0,
        "cleanup_expired should report 0 on a second call"
    );

    // Fresh job should still be present.
    assert!(
        store.remove("fresh-1").expect("remove").is_some(),
        "fresh-1 should survive cleanup"
    );

    // Expired job should be gone.
    assert!(
        store.remove("exp-1").expect("remove").is_none(),
        "exp-1 should have been evicted by cleanup"
    );
}

// ── Phase 2 focus target validation tests ──

use crate::insert_session::ForegroundWindowInfo;

fn fg_info(window_handle: Option<&str>, focus_handle: Option<&str>) -> ForegroundWindowInfo {
    ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: window_handle.map(|s| s.to_string()),
        focus_handle: focus_handle.map(|s| s.to_string()),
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
    // Target captured a window-level focus_handle; current foreground has the same.
    let target = focus_target("focus:bundle:com.apple.Terminal#window:server1");
    let current = fg_info(
        Some("bundle:com.apple.Terminal"),
        Some("bundle:com.apple.Terminal#window:server1"),
    );
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_rejects_same_app_different_window() {
    // THE KEY BUG-FIX: same bundle_id (app-level match) but different window title.
    // Old code using previous_window + window_handle would pass; new code using
    // per-job target with focus_handle correctly rejects.
    let target = focus_target("focus:bundle:com.apple.Terminal#window:server1");
    let current = fg_info(
        Some("bundle:com.apple.Terminal"),
        Some("bundle:com.apple.Terminal#window:server2"),
    );
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_falls_back_to_window_handle_when_current_lacks_focus() {
    // Target has window-level handle, but current foreground couldn't resolve
    // its focus_handle (e.g. accessibility denied). Fall back to app-level
    // comparison by stripping "#window:...".
    let target = focus_target("focus:bundle:com.apple.Terminal#window:server1");
    let current = fg_info(Some("bundle:com.apple.Terminal"), None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_fallback_rejects_different_app() {
    // Target has window-level handle, current has no focus_handle, and the
    // app-level handles don't match.
    let target = focus_target("focus:bundle:com.apple.Terminal#window:server1");
    let current = fg_info(Some("bundle:com.googlecode.iterm2"), None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_matches_app_level_handle() {
    // Target only has app-level handle (window title wasn't resolved at trigger
    // time either). Compare window_handle to window_handle.
    let target = focus_target("focus:bundle:com.apple.Terminal");
    let current = fg_info(Some("bundle:com.apple.Terminal"), None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_rejects_different_app_app_level() {
    let target = focus_target("focus:bundle:com.apple.Terminal");
    let current = fg_info(Some("bundle:com.apple.Safari"), None);
    assert!(!super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_allows_unknown_prefix() {
    // If the target key doesn't use "focus:" prefix, we can't validate — allow.
    let target = focus_target("window:bundle:com.apple.Terminal");
    let current = fg_info(Some("bundle:com.apple.Safari"), None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_allows_empty_handle() {
    let target = focus_target("focus:");
    let current = fg_info(Some("bundle:com.apple.Safari"), None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_pid_handle_matches() {
    // Fallback to PID when bundle_id wasn't available.
    let target = focus_target("focus:pid:12345");
    let current = fg_info(Some("pid:12345"), None);
    assert!(super::validate_phase2_focus_target(&target, &current));
}

#[test]
fn phase2_focus_target_pid_handle_rejects_different_pid() {
    let target = focus_target("focus:pid:12345");
    let current = fg_info(Some("pid:99999"), None);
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
    let now = Instant::now();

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
        created_at: now,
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
        created_at: now,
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
fn peek_pending_requests_evicts_expired_jobs() {
    let store = PendingTemplateJobStore::new();

    let Some(expired) = expired_instant() else {
        eprintln!("Skipping: system uptime < 301 s, cannot create expired Instant");
        return;
    };

    // Insert one expired and one fresh job.
    store
        .insert(make_pending_job("expired-peek", expired))
        .expect("insert expired should succeed");
    store
        .insert(make_pending_job("fresh-peek", Instant::now()))
        .expect("insert fresh should succeed");

    // Peek should evict the expired job and only return the fresh one.
    let requests = store.peek_pending_requests().expect("peek should succeed");
    assert_eq!(
        requests.len(),
        1,
        "peek should only return non-expired jobs"
    );
    assert_eq!(requests[0].request_id, "fresh-peek");

    // The expired job should have been evicted.
    assert!(
        store.remove("expired-peek").expect("remove").is_none(),
        "expired job should have been evicted by peek"
    );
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
