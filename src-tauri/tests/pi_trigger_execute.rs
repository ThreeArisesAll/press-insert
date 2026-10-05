//! End-to-end integration tests for the direct-insert trigger execution flow.
//!
//! These tests build a real Tauri app on the mock runtime, wire up an in-memory
//! SQLite database, and drive [`pi_lib::pi_trigger::execute_trigger_job`]
//! directly. They verify that the backend emits the correct IPC events for the
//! full direct-insert lifecycle: missing content, template cancellation, and
//! fail-closed target validation.
//!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use pi_lib::database::DatabaseState;
use pi_lib::events::{
    PI_DIRECT_INSERT_CLEARED as DIRECT_INSERT_CLEARED_EVENT,
    PI_INSERT_SUCCESS as INSERT_SUCCESS_EVENT, PI_LOOKUP_FAILED as LOOKUP_FAILED_EVENT,
    PI_TEMPLATE_VALUES_REQUESTED as TEMPLATE_VALUES_REQUESTED_EVENT,
};
use pi_lib::insert_session::{
    ForegroundWindowInfo, InsertSessionGuard, InsertSessionOwner, ShortcutGlobalState,
};
use pi_lib::insert_types::RapidToken;
use pi_lib::pi_trigger::{execute_trigger_job, PendingTemplateJobStore};
use std::sync::Arc;
use tauri::{Listener, Manager};

fn create_test_app() -> (
    tauri::App<tauri::test::MockRuntime>,
    tauri::AppHandle<tauri::test::MockRuntime>,
) {
    // Direct Insert reads the same native confirmed preferences as Quick. Keep
    // fixture storage isolated and initialize that actual owner once per process.
    static COORDINATOR: std::sync::OnceLock<Arc<pi_lib::coordinator::Coordinator>> =
        std::sync::OnceLock::new();
    let coordinator = COORDINATOR.get_or_init(|| {
        static ROOT: std::sync::OnceLock<tempfile::TempDir> = std::sync::OnceLock::new();
        let root = ROOT.get_or_init(|| tempfile::tempdir().unwrap());
        std::env::set_var("PRESSINSERT_DESKTOP_E2E", "1");
        std::env::set_var("PRESSINSERT_E2E_DATA_DIR", root.path());
        std::env::set_var(
            "PRESSINSERT_E2E_CREDENTIAL_NAMESPACE",
            "direct-insert-integration-fixture",
        );
        Arc::new(pi_lib::coordinator::Coordinator::try_new().unwrap())
    });
    let app = tauri::test::mock_app();
    app.manage(Arc::clone(coordinator));
    let app_handle = app.app_handle().clone();

    let database_state = DatabaseState::in_memory().expect("failed to create in-memory database");
    app.manage(database_state);

    let shortcut_state = ShortcutGlobalState::new();
    app.manage(shortcut_state);

    let pending_store = PendingTemplateJobStore::new();
    app.manage(pending_store);

    (app, app_handle)
}

fn seed_text_content(app: &tauri::App<tauri::test::MockRuntime>, rapid_id: i64, text: &str) {
    let state = app.state::<DatabaseState>();
    state
        .with_connection(|conn| {
            let now = chrono::Utc::now().timestamp();
            conn.execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES ('Test Library', 'custom', 0, ?1, ?1)",
                [now],
            )?;
            let library_id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO contents (
                    rapid_id, library_id, content_type, text_value, tags, position, created_at, updated_at
                 ) VALUES (?1, ?2, 'text', ?3, '[]', 0, ?4, ?4)",
                rusqlite::params![rapid_id, library_id, text, now],
            )?;
            Ok(())
        })
        .expect("failed to seed test content");
}

#[test]
fn missing_rapid_id_without_target_does_not_emit_direct_insert_cleared() {
    let (app, app_handle) = create_test_app();
    let cleared_count = Arc::new(std::sync::Mutex::new(0usize));
    let failed_count = Arc::new(std::sync::Mutex::new(0usize));

    let cleared_handler = {
        let cleared_count = Arc::clone(&cleared_count);
        app.listen(DIRECT_INSERT_CLEARED_EVENT, move |_event| {
            *cleared_count.lock().unwrap() += 1;
        })
    };
    let failed_handler = {
        let failed_count = Arc::clone(&failed_count);
        app.listen(LOOKUP_FAILED_EVENT, move |_event| {
            *failed_count.lock().unwrap() += 1;
        })
    };

    let result = execute_trigger_job(&app_handle, &[RapidToken::Id(999)], 5, None, |count| {
        panic!("must not request {count} backspaces without a validated target");
    });

    assert!(result.is_err());
    assert_eq!(*cleared_count.lock().unwrap(), 0);
    assert_eq!(*failed_count.lock().unwrap(), 0);

    app.unlisten(cleared_handler);
    app.unlisten(failed_handler);
}

#[test]
fn non_silent_lookup_error_does_not_emit_direct_insert_cleared() {
    // `execute_trigger_job` itself only emits `direct_insert_cleared` for silent
    // clear failures; non-suppressed lookup errors are reported by the caller
    // (`process_trigger_job`) via `lookup_failed`. This test verifies that the
    // internal boundary does not leak `direct_insert_cleared` for plain errors.
    let (app, app_handle) = create_test_app();
    let cleared_count = Arc::new(std::sync::Mutex::new(0usize));

    let handler = {
        let cleared_count = Arc::clone(&cleared_count);
        app.listen(DIRECT_INSERT_CLEARED_EVENT, move |_event| {
            *cleared_count.lock().unwrap() += 1;
        })
    };

    let result = execute_trigger_job(&app_handle, &[], 3, None, |_count| Ok(()));

    assert!(result.is_err());
    assert_eq!(*cleared_count.lock().unwrap(), 0);

    app.unlisten(handler);
}

#[test]
fn busy_session_rejects_direct_insert_without_changing_target_or_clearing_trigger() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 88, "world");

    let state = app_handle.state::<ShortcutGlobalState>();
    let main_window_target = ForegroundWindowInfo {
        window_title: Some("Target A".to_string()),
        process_name: Some("External A".to_string()),
        window_handle: Some("target-a".to_string()),
        focus_handle: Some("target-a-window".to_string()),
    };
    let trigger_target = ForegroundWindowInfo {
        window_title: Some("Target B".to_string()),
        process_name: Some("External B".to_string()),
        window_handle: Some("target-b".to_string()),
        focus_handle: Some("target-b-window".to_string()),
    };
    state.set_target_application(Some(main_window_target));

    for owner in [
        InsertSessionOwner::MainWindow,
        InsertSessionOwner::DirectInsert,
    ] {
        let _guard = InsertSessionGuard::new(state.inner(), owner).unwrap();
        let backspace_calls = std::cell::Cell::new(0);
        let result = execute_trigger_job(
            &app_handle,
            &[RapidToken::Id(88)],
            5,
            Some(trigger_target.clone()),
            |_| {
                backspace_calls.set(backspace_calls.get() + 1);
                Ok(())
            },
        );

        assert!(result.is_err(), "{owner:?} must block Direct Insert");
        assert_eq!(
            backspace_calls.get(),
            0,
            "conflict must not clear the trigger"
        );
        assert_eq!(
            state
                .target_application_snapshot()
                .unwrap()
                .window_handle
                .as_deref(),
            Some("target-a"),
            "rejected trigger must not change the main window target"
        );
        assert!(
            app_handle
                .state::<PendingTemplateJobStore>()
                .peek_pending_requests()
                .unwrap()
                .is_empty(),
            "rejected trigger must not leave a template request"
        );
    }
}

#[test]
fn template_phase1_rejects_unavailable_targets_without_publishing_a_request() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 42, "hello {{name}}");
    let emitted_events = Arc::new(std::sync::Mutex::new(Vec::new()));
    let listeners: Vec<_> = [
        TEMPLATE_VALUES_REQUESTED_EVENT,
        LOOKUP_FAILED_EVENT,
        INSERT_SUCCESS_EVENT,
        DIRECT_INSERT_CLEARED_EVENT,
    ]
    .into_iter()
    .map(|event_name| {
        let emitted_events = Arc::clone(&emitted_events);
        app.listen(event_name, move |_| {
            emitted_events.lock().unwrap().push(event_name);
        })
    })
    .collect();
    let weak_target = ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: None,
        focus_handle: Some("focus:123".to_string()),
    };
    let blank_target = ForegroundWindowInfo {
        window_title: None,
        process_name: None,
        window_handle: Some("  ".to_string()),
        focus_handle: None,
    };
    let app_owned_target = ForegroundWindowInfo {
        window_title: None,
        process_name: Some(format!("PID: {}", std::process::id())),
        window_handle: Some("0x1".to_string()),
        focus_handle: None,
    };

    for target in [
        None,
        Some(weak_target),
        Some(blank_target),
        Some(app_owned_target),
    ] {
        let error = execute_trigger_job(&app_handle, &[RapidToken::Id(42)], 5, target, |_| {
            panic!("an unavailable target must not receive backspace")
        })
        .unwrap_err();
        assert_eq!(
            error.to_string(),
            "Target application is unavailable. Focus the destination application, then return to PressInsert and try again."
        );
        assert!(app_handle
            .state::<PendingTemplateJobStore>()
            .peek_pending_requests()
            .unwrap()
            .is_empty());
        assert!(emitted_events.lock().unwrap().is_empty());
        let state = app_handle.state::<ShortcutGlobalState>();
        assert!(InsertSessionGuard::new(state.inner(), InsertSessionOwner::DirectInsert).is_ok());
    }

    for listener in listeners {
        app.unlisten(listener);
    }
}

#[test]
fn text_insert_without_target_fails_closed() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 7, "world");

    let success_count = Arc::new(std::sync::Mutex::new(0usize));

    let handler = {
        let success_count = Arc::clone(&success_count);
        app.listen(INSERT_SUCCESS_EVENT, move |_event| {
            *success_count.lock().unwrap() += 1;
        })
    };

    let result = execute_trigger_job(&app_handle, &[RapidToken::Id(7)], 2, None, |count| {
        assert_eq!(count, 2);
        Ok(())
    });

    let error = result.expect_err("insert without a target application must fail");
    assert!(
        error
            .to_string()
            .contains("Target application is unavailable"),
        "error should explain that no safe target is available"
    );
    assert_eq!(
        *success_count.lock().unwrap(),
        0,
        "failed insert must not emit success"
    );

    app.unlisten(handler);
}

#[test]
fn regression_missing_token_must_not_delete_in_unvalidated_current_window() {
    let (app, app_handle) = create_test_app();
    let cleared = Arc::new(std::sync::Mutex::new(0));
    let count_for_event = Arc::clone(&cleared);
    app.listen(DIRECT_INSERT_CLEARED_EVENT, move |_| {
        *count_for_event.lock().unwrap() += 1
    });
    let weak = ForegroundWindowInfo {
        window_title: Some("External document".into()),
        process_name: None,
        window_handle: None,
        focus_handle: None,
    };
    let owned = ForegroundWindowInfo {
        window_title: Some("PressInsert".into()),
        process_name: Some(format!("PID: {}", std::process::id())),
        window_handle: Some("self".into()),
        focus_handle: None,
    };
    for tokens in [
        vec![RapidToken::Id(987654)],
        vec![RapidToken::Alias("missing-alias".into())],
    ] {
        for target in [None, Some(weak.clone()), Some(owned.clone())] {
            let count = std::cell::Cell::new(0usize);
            let result = execute_trigger_job(&app_handle, &tokens, 8, target, |n| {
                count.set(count.get() + n);
                Ok(())
            });
            assert!(result.is_err());
            assert_eq!(count.get(), 0, "unvalidated global backspace must not run");
        }
    }
    assert_eq!(*cleared.lock().unwrap(), 0);
}
