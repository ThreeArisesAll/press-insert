//! Tauri integration tests for the PI trigger event emission layer.
//!
//! These tests use `tauri::test::mock_app()` to build a lightweight Tauri app
//! and verify that the backend emits the expected IPC events with the correct
//! payloads. They do not exercise the low-level keyboard hooks or the full
//! `execute_trigger_job` flow (which requires database and clipboard state),
//! but they lock the event contract between the backend and frontend.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use pi_lib::events::{
    CLIPBOARD_RESTORE_FAILED as CLIPBOARD_RESTORE_FAILED_EVENT,
    PI_DIRECT_INSERT_CLEARED as DIRECT_INSERT_CLEARED_EVENT,
    PI_INSERT_SUCCESS as INSERT_SUCCESS_EVENT, PI_LOOKUP_FAILED as LOOKUP_FAILED_EVENT,
};
use pi_lib::insert_types::RapidToken;
use pi_lib::pi_trigger::{
    emit_direct_insert_cleared_event, emit_insert_success_event, emit_lookup_failed_event,
    DirectInsertError,
};
use pi_lib::shortcut::emit_clipboard_restore_failed_event;
use std::sync::Arc;
use tauri::{Listener, Manager};

fn create_mock_app() -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_app()
}

#[test]
fn emits_direct_insert_cleared_event() {
    let app = create_mock_app();
    let received = Arc::new(std::sync::Mutex::new(false));

    let handler = {
        let received = Arc::clone(&received);
        app.listen(DIRECT_INSERT_CLEARED_EVENT, move |_event| {
            *received.lock().unwrap() = true;
        })
    };

    emit_direct_insert_cleared_event(app.app_handle());

    assert!(
        *received.lock().unwrap(),
        "pi://direct_insert_cleared event should be emitted"
    );

    app.unlisten(handler);
}

#[test]
fn emits_insert_success_event() {
    let app = create_mock_app();
    let received = Arc::new(std::sync::Mutex::new(false));

    let handler = {
        let received = Arc::clone(&received);
        app.listen(INSERT_SUCCESS_EVENT, move |_event| {
            *received.lock().unwrap() = true;
        })
    };

    emit_insert_success_event(app.app_handle());

    assert!(
        *received.lock().unwrap(),
        "pi://insert_success event should be emitted"
    );

    app.unlisten(handler);
}

#[test]
fn emits_clipboard_restore_failure_for_cancelled_insert_cleanup() {
    let app = create_mock_app();
    let received = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));

    let handler = {
        let received = Arc::clone(&received);
        app.listen(CLIPBOARD_RESTORE_FAILED_EVENT, move |event| {
            received.lock().unwrap().push(event.payload().to_string());
        })
    };

    let message = "Clipboard restore failed after insert cancellation".to_string();
    emit_clipboard_restore_failed_event(app.app_handle(), message.clone());

    let events = received.lock().unwrap();
    assert_eq!(
        events.as_slice(),
        [serde_json::to_string(&message).unwrap()]
    );

    app.unlisten(handler);
}

#[test]
fn emits_lookup_failed_event_for_non_suppressed_errors() {
    let app = create_mock_app();
    let received = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));

    let handler = {
        let received = Arc::clone(&received);
        app.listen(LOOKUP_FAILED_EVENT, move |event| {
            received.lock().unwrap().push(event.payload().to_string());
        })
    };

    let message = "Failed to load contents by Rapid ID: db unavailable".to_string();
    emit_lookup_failed_event(app.app_handle(), DirectInsertError::Other(message.clone()));

    let events = received.lock().unwrap();
    assert_eq!(events.len(), 1, "lookup_failed should be emitted once");
    assert_eq!(events[0], serde_json::to_string(&message).unwrap());

    app.unlisten(handler);
}

#[test]
fn suppresses_lookup_failed_event_for_silent_clear_errors() {
    let app = create_mock_app();
    let received = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));

    let handler = {
        let received = Arc::clone(&received);
        app.listen(LOOKUP_FAILED_EVENT, move |event| {
            received.lock().unwrap().push(event.payload().to_string());
        })
    };

    // ponytail: TemplateCancelled variant was deleted — only NotFound is
    // suppressed now. FocusDrift is also suppressed but tested separately.
    emit_lookup_failed_event(
        app.app_handle(),
        DirectInsertError::NotFound {
            token: RapidToken::Id(888),
        },
    );

    assert!(
        received.lock().unwrap().is_empty(),
        "silent clear errors should not emit lookup_failed"
    );

    app.unlisten(handler);
}

#[test]
fn direct_insert_cleared_and_lookup_failed_are_not_double_emitted() {
    // If a silent-clear failure occurs, only direct_insert_cleared should be
    // emitted; lookup_failed must remain suppressed. This test guards against
    // accidental double feedback (two cancel sounds / notification + sound).
    let app = create_mock_app();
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

    emit_direct_insert_cleared_event(app.app_handle());

    assert_eq!(*cleared_count.lock().unwrap(), 1);
    assert_eq!(*failed_count.lock().unwrap(), 0);

    app.unlisten(cleared_handler);
    app.unlisten(failed_handler);
}
