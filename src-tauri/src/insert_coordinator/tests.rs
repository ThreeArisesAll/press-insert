//! Tests for ShortcutGlobalState — session and window state.
//!
//! ponytail: InsertPhase state machine tests removed — the state machine
//! was deleted. Only session/window/state tests remain.

use super::ShortcutGlobalState;
use crate::insert_session::{
    active_insert_session, begin_insert_session, clear_insert_session,
    end_main_window_input_flow, ForegroundWindowInfo, InsertSessionOwner,
};

#[test]
fn new_coordinator_has_no_active_session() {
    let coordinator = ShortcutGlobalState::new();
    assert!(active_insert_session(&coordinator).unwrap().is_none());
}

#[test]
fn session_lifecycle() {
    let coordinator = ShortcutGlobalState::new();

    // No session initially
    assert!(active_insert_session(&coordinator).unwrap().is_none());

    // Begin a session
    begin_insert_session(&coordinator, InsertSessionOwner::MainWindow, None).unwrap();
    let session = active_insert_session(&coordinator).unwrap().unwrap();
    assert_eq!(session.owner, InsertSessionOwner::MainWindow);

    // Clear the session
    clear_insert_session(&coordinator, InsertSessionOwner::MainWindow)
        .unwrap();
    assert!(active_insert_session(&coordinator).unwrap().is_none());
}

#[test]
fn conflict_detection() {
    let coordinator = ShortcutGlobalState::new();

    // Begin Main Window session
    begin_insert_session(&coordinator, InsertSessionOwner::MainWindow, None).unwrap();

    // Direct Insert should conflict
    let result = coordinator.ensure_session_available(InsertSessionOwner::DirectInsert);
    assert!(result.is_err());

    // Main Window should not conflict with itself
    let result = coordinator.ensure_session_available(InsertSessionOwner::MainWindow);
    assert!(result.is_ok());
}

#[test]
fn window_visibility_tracking() {
    let coordinator = ShortcutGlobalState::new();

    assert!(!coordinator.is_window_visible());
    coordinator.set_window_visible(true).unwrap();
    assert!(coordinator.is_window_visible());
    coordinator.set_window_visible(false).unwrap();
    assert!(!coordinator.is_window_visible());
}

#[test]
fn previous_window_snapshot() {
    let coordinator = ShortcutGlobalState::new();

    assert!(coordinator.previous_window_snapshot().is_none());

    let window = ForegroundWindowInfo {
        window_title: Some("Test Window".to_string()),
        process_name: Some("test".to_string()),
        window_handle: Some("handle:123".to_string()),
        focus_handle: Some("focus:456".to_string()),
        window_id: None,
    };
    coordinator.set_previous_window(Some(window.clone()));

    let snapshot = coordinator.previous_window_snapshot().unwrap();
    assert_eq!(snapshot.window_title, Some("Test Window".to_string()));
}

#[test]
fn end_main_window_input_flow_clears_state() {
    let coordinator = ShortcutGlobalState::new();

    begin_insert_session(&coordinator, InsertSessionOwner::MainWindow, None).unwrap();
    coordinator.set_window_visible(true).unwrap();

    end_main_window_input_flow(&coordinator).unwrap();

    assert!(!coordinator.is_window_visible());
    assert!(active_insert_session(&coordinator).unwrap().is_none());
}

#[test]
fn previous_window_strong_target() {
    let coordinator = ShortcutGlobalState::new();

    // No window → no strong target
    assert!(!coordinator.previous_window_has_strong_target());

    // Window with focus handle → strong target
    let window = ForegroundWindowInfo {
        window_title: Some("Test".to_string()),
        process_name: Some("test".to_string()),
        window_handle: Some("handle:123".to_string()),
        focus_handle: Some("focus:456".to_string()),
        window_id: None,
    };
    coordinator.set_previous_window(Some(window));
    assert!(coordinator.previous_window_has_strong_target());
}

#[test]
fn shortcut_global_state_wraps_coordinator() {
    let state = ShortcutGlobalState::new();

    // Accessible through Deref
    assert!(active_insert_session(&state).unwrap().is_none());
    assert!(!state.is_window_visible());
}

#[test]
fn cancel_clears_sessions() {
    let coordinator = ShortcutGlobalState::new();

    begin_insert_session(&coordinator, InsertSessionOwner::DirectInsert, None).unwrap();
    assert!(active_insert_session(&coordinator).unwrap().is_some());

    coordinator.cancel();

    assert!(active_insert_session(&coordinator).unwrap().is_none());
}
