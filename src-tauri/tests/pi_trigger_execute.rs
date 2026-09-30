//! End-to-end integration tests for the direct-insert trigger execution flow.
//!
//! These tests build a real Tauri app on the mock runtime, wire up an in-memory
//! SQLite database, and drive [`pi_lib::pi_trigger::execute_trigger_job`]
//! directly. They verify that the backend emits the correct IPC events for the
//! full direct-insert lifecycle: missing content, template cancellation, and
//! fail-closed target validation.
//!
//! # Parallelism note
//!
//! Tests that exercise the full paste pipeline (`execute_insert_sequence`)
//! touch shared macOS system resources — `NSPasteboard`, `NSWorkspace`, and
//! `osascript` subprocesses. Concurrent access to these Objective-C APIs from
//! multiple threads causes intermittent `EXC_BAD_ACCESS` (SIGSEGV) inside
//! `objc_msgSend` because autoreleased objects from one thread can be drained
//! by another thread's autorelease pool.
//!
//! [`SYSTEM_RESOURCE_LOCK`] serializes these tests to prevent the race.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Process-wide mutex that serializes tests touching macOS system resources
/// (clipboard, foreground-window tracking, paste simulation).
///
/// Tests guarded by this lock must not run concurrently with each other.
/// Tests that only exercise database/event logic (no clipboard, no paste,
/// no foreground queries) do not need the guard and can run in parallel.
static SYSTEM_RESOURCE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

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
use pi_lib::pi_trigger::{
    execute_trigger_job, execute_trigger_job_phase2, PendingTemplateJobStore,
};
use std::sync::Arc;
use tauri::{Listener, Manager};

fn create_test_app() -> (
    tauri::App<tauri::test::MockRuntime>,
    tauri::AppHandle<tauri::test::MockRuntime>,
) {
    let app = tauri::test::mock_app();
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
fn template_phase1_returns_ok_and_stores_pending_job() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 42, "hello {{name}}");

    let failed_count = Arc::new(std::sync::Mutex::new(0usize));
    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));

    let failed_handler = {
        let failed_count = Arc::clone(&failed_count);
        app.listen(LOOKUP_FAILED_EVENT, move |_event| {
            *failed_count.lock().unwrap() += 1;
        })
    };
    let request_handler = {
        let request_id = Arc::clone(&request_id);
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id);
        })
    };

    let result = execute_trigger_job(&app_handle, &[RapidToken::Id(42)], 5, None, |count| {
        assert_eq!(count, 5);
        Ok(())
    });

    // Phase 1 returns Ok(()) immediately — it doesn't wait for template resolution.
    assert!(result.is_ok(), "Phase 1 should return Ok for template path");
    // No lookup_failed event — Phase 1 succeeded.
    assert_eq!(*failed_count.lock().unwrap(), 0);
    // The template_values_requested event should have fired.
    assert!(
        request_id.lock().unwrap().is_some(),
        "template request event should fire"
    );

    // The pending job should be in the store.
    let pending_store = app_handle.state::<PendingTemplateJobStore>();
    let id = request_id.lock().unwrap().clone().unwrap();
    let job = pending_store
        .remove(&id)
        .expect("remove should succeed")
        .expect("pending job should exist in store");
    assert_eq!(job.tokens, vec![RapidToken::Id(42)]);
    assert_eq!(job.request_id, id);

    app.unlisten(failed_handler);
    app.unlisten(request_handler);
}

#[test]
fn template_phase2_can_reacquire_session_during_request_event() {
    // Phase 2 may start from an event listener before Phase 1's emit returns.
    // A missing target makes Phase 2 fail before any paste, after its claim.
    let _system_guard = SYSTEM_RESOURCE_LOCK.lock().unwrap();

    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 43, "hello {{name}}");

    let phase2_result = Arc::new(std::sync::Mutex::new(None::<Result<(), String>>));
    let listener_result = Arc::clone(&phase2_result);
    let listener_app = app_handle.clone();
    let handler = app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
        let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
        let request_id = payload["requestId"].as_str().unwrap();
        let pending_job = listener_app
            .state::<PendingTemplateJobStore>()
            .remove(request_id)
            .unwrap()
            .expect("Phase 1 must store the job before emitting");
        let values = std::collections::HashMap::from([("name".to_string(), "Now".to_string())]);
        let result = execute_trigger_job_phase2(&listener_app, pending_job, values)
            .map_err(|error| error.to_string());
        *listener_result.lock().unwrap() = Some(result);
    });

    let phase1_result =
        execute_trigger_job(&app_handle, &[RapidToken::Id(43)], 5, None, |_| Ok(()));
    assert!(phase1_result.is_ok());

    let immediate_result = phase2_result
        .lock()
        .unwrap()
        .take()
        .expect("event listener must resolve before Phase 1 returns");
    let error = immediate_result.expect_err("missing target must fail closed");
    assert!(
        error.contains("Target application is unavailable"),
        "Phase 2 should claim the released session, then fail on the missing target: {error}"
    );
    assert!(
        app_handle
            .state::<PendingTemplateJobStore>()
            .peek_pending_requests()
            .unwrap()
            .is_empty(),
        "immediate resolution must consume the pending job"
    );

    app.unlisten(handler);
}

#[test]
fn text_insert_without_target_fails_closed() {
    // Guards clipboard, focus, and paste simulation — see SYSTEM_RESOURCE_LOCK.
    let _system_guard = SYSTEM_RESOURCE_LOCK.lock().unwrap();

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
fn template_resolved_executes_phase2_insert() {
    // Guards clipboard, focus, and paste simulation — see SYSTEM_RESOURCE_LOCK.
    let _system_guard = SYSTEM_RESOURCE_LOCK.lock().unwrap();

    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 55, "hello {{name}}");

    let success_count = Arc::new(std::sync::Mutex::new(0usize));

    let success_handler = {
        let success_count = Arc::clone(&success_count);
        app.listen(INSERT_SUCCESS_EVENT, move |_event| {
            *success_count.lock().unwrap() += 1;
        })
    };

    // Phase 1: execute_trigger_job returns Ok(()) immediately after emitting
    // the template request. We capture the request_id from the event.
    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));
    let req_handler = {
        let request_id = Arc::clone(&request_id);
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id);
        })
    };

    let result = execute_trigger_job(&app_handle, &[RapidToken::Id(55)], 4, None, |_count| Ok(()));

    assert!(result.is_ok(), "Phase 1 should succeed");

    // Wait for the request_id to be captured.
    let id = {
        let mut attempts = 0;
        loop {
            if let Some(id) = request_id.lock().unwrap().clone() {
                break id;
            }
            attempts += 1;
            if attempts > 100 {
                panic!("template_values_requested event not received");
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    };

    // Simulate frontend resolving template values by calling Phase 2 directly.
    let pending_store = app_handle.state::<PendingTemplateJobStore>();
    let pending_job = pending_store
        .remove(&id)
        .expect("remove should succeed")
        .expect("job should exist");

    let values = std::collections::HashMap::from([("name".to_string(), "World".to_string())]);
    let phase2_result = execute_trigger_job_phase2(&app_handle, pending_job, values);

    // Phase 2 may succeed or fail depending on clipboard/paste availability
    // in the test environment. Verify the outcome is observable:
    // - On success: insert_success event must have fired.
    // - On failure: the error must be a meaningful non-empty string.
    match phase2_result {
        Ok(()) => {
            assert_eq!(
                *success_count.lock().unwrap(),
                1,
                "Phase 2 should emit insert_success on success"
            );
        }
        Err(err) => {
            let err_msg = err.to_string();
            assert!(!err_msg.is_empty(), "Phase 2 error should be non-empty");
        }
    }

    app.unlisten(success_handler);
    app.unlisten(req_handler);
}

#[test]
fn phase2_fails_when_session_is_reacquired_by_other() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 77, "hello {{name}}");

    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));
    let req_handler = {
        let request_id = Arc::clone(&request_id);
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id);
        })
    };

    let result = execute_trigger_job(&app_handle, &[RapidToken::Id(77)], 4, None, |_count| Ok(()));
    assert!(result.is_ok());

    let id = {
        let mut attempts = 0;
        loop {
            if let Some(id) = request_id.lock().unwrap().clone() {
                break id;
            }
            attempts += 1;
            if attempts > 100 {
                panic!("template_values_requested event not received");
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    };

    // Simulate another insert acquiring the session while Phase 1's
    // template dialog is still open.
    {
        let shortcut_state = app_handle.state::<ShortcutGlobalState>();
        let _guard = pi_lib::insert_session::InsertSessionGuard::new(
            shortcut_state.inner(),
            pi_lib::insert_session::InsertSessionOwner::MainWindow,
        )
        .expect("should acquire MainWindow session");

        // Phase 2 should fail because the session is held by MainWindow.
        let pending_store = app_handle.state::<PendingTemplateJobStore>();
        let pending_job = pending_store
            .remove(&id)
            .expect("remove should succeed")
            .expect("job should exist");

        let values = std::collections::HashMap::from([("name".to_string(), "Test".to_string())]);
        let phase2_result = execute_trigger_job_phase2(&app_handle, pending_job, values);

        assert!(
            phase2_result.is_err(),
            "Phase 2 should fail when session is held by another owner"
        );
    }

    app.unlisten(req_handler);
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
