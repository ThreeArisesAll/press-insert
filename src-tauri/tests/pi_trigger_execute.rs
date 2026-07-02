//! End-to-end integration tests for the direct-insert trigger execution flow.
//!
//! These tests build a real Tauri app on the mock runtime, wire up an in-memory
//! SQLite database, and drive [`press_insert_lib::pi_trigger::execute_trigger_job`]
//! directly. They verify that the backend emits the correct IPC events for the
//! full direct-insert lifecycle: missing content, template cancellation, and
//! successful insertion.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use press_insert_lib::database::DatabaseState;
use press_insert_lib::events::{
    PI_DIRECT_INSERT_CLEARED as DIRECT_INSERT_CLEARED_EVENT,
    PI_INSERT_SUCCESS as INSERT_SUCCESS_EVENT, PI_LOOKUP_FAILED as LOOKUP_FAILED_EVENT,
    PI_TEMPLATE_VALUES_REQUESTED as TEMPLATE_VALUES_REQUESTED_EVENT,
};
use press_insert_lib::insert_coordinator::ShortcutGlobalState;
use press_insert_lib::pi_trigger::{
    cancel_direct_insert_template_request, execute_trigger_job, DirectInsertTemplateState,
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

    let template_state = DirectInsertTemplateState::new();
    app.manage(template_state);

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
fn missing_rapid_id_emits_direct_insert_cleared() {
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

    let result = execute_trigger_job(
        &app_handle,
        &[999],
        5,
        None,
        || Ok(()),
        |count| {
            assert_eq!(count, 5);
            Ok(())
        },
    );

    assert!(result.is_err());
    assert_eq!(*cleared_count.lock().unwrap(), 1);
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

    let result = execute_trigger_job(&app_handle, &[], 3, None, || Ok(()), |_count| Ok(()));

    assert!(result.is_err());
    assert_eq!(*cleared_count.lock().unwrap(), 0);

    app.unlisten(handler);
}

#[test]
fn template_cancel_emits_direct_insert_cleared() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 42, "hello {{name}}");

    let cleared_count = Arc::new(std::sync::Mutex::new(0usize));
    let failed_count = Arc::new(std::sync::Mutex::new(0usize));
    let request_id = Arc::new(std::sync::Mutex::new(None::<String>));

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
    let request_handler = {
        let request_id = Arc::clone(&request_id);
        let listener_app_handle = app_handle.clone();
        app.listen(TEMPLATE_VALUES_REQUESTED_EVENT, move |event| {
            let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = payload["requestId"].as_str().unwrap().to_string();
            *request_id.lock().unwrap() = Some(id.clone());
            // Simulate frontend cancelling the template dialog.
            let template_state = listener_app_handle.state::<DirectInsertTemplateState>();
            let _ = cancel_direct_insert_template_request(&template_state, &id);
        })
    };

    let result = execute_trigger_job(
        &app_handle,
        &[42],
        5,
        None,
        || Ok(()),
        |count| {
            assert_eq!(count, 5);
            Ok(())
        },
    );

    assert!(result.is_err());
    assert_eq!(*cleared_count.lock().unwrap(), 1);
    assert_eq!(*failed_count.lock().unwrap(), 0);
    assert!(request_id.lock().unwrap().is_some());

    app.unlisten(cleared_handler);
    app.unlisten(failed_handler);
    app.unlisten(request_handler);
}

#[test]
fn successful_text_insert_emits_insert_success() {
    let (app, app_handle) = create_test_app();
    seed_text_content(&app, 7, "world");

    let success_count = Arc::new(std::sync::Mutex::new(0usize));

    let handler = {
        let success_count = Arc::clone(&success_count);
        app.listen(INSERT_SUCCESS_EVENT, move |_event| {
            *success_count.lock().unwrap() += 1;
        })
    };

    let result = execute_trigger_job(
        &app_handle,
        &[7],
        2,
        None,
        || Ok(()),
        |count| {
            assert_eq!(count, 2);
            Ok(())
        },
    );

    assert!(result.is_ok());
    assert_eq!(*success_count.lock().unwrap(), 1);

    app.unlisten(handler);
}
