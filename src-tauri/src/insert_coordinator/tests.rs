//! Tests for ShortcutGlobalState — session and window state.

use super::ShortcutGlobalState;
use crate::insert_session::{
    begin_insert_session_atomic, clear_insert_session, lock_active_session,
    set_main_window_visibility, target_application_has_strong_target, ForegroundWindowInfo,
    InsertSessionOwner,
};

#[test]
fn session_lifecycle() {
    let coordinator = ShortcutGlobalState::new();

    // No session initially
    assert!(lock_active_session(&coordinator).unwrap().is_none());

    // Begin a session
    begin_insert_session_atomic(&coordinator, InsertSessionOwner::MainWindow, None).unwrap();
    {
        let guard = lock_active_session(&coordinator).unwrap();
        let session = guard.as_ref().unwrap();
        assert_eq!(session.owner, InsertSessionOwner::MainWindow);
    }

    // Clear the session
    clear_insert_session(&coordinator, InsertSessionOwner::MainWindow).unwrap();
    assert!(lock_active_session(&coordinator).unwrap().is_none());
}

#[test]
fn conflict_detection() {
    let coordinator = ShortcutGlobalState::new();

    // Begin Main Window session
    begin_insert_session_atomic(&coordinator, InsertSessionOwner::MainWindow, None).unwrap();

    // Direct Insert should conflict
    let result = begin_insert_session_atomic(&coordinator, InsertSessionOwner::DirectInsert, None);
    assert!(result.is_err());

    // Main Window should not conflict with itself
    let result = begin_insert_session_atomic(&coordinator, InsertSessionOwner::MainWindow, None);
    assert!(result.is_ok());
}

#[test]
fn window_visibility_tracking() {
    let coordinator = ShortcutGlobalState::new();

    assert!(!*coordinator.is_window_visible.lock().unwrap());
    set_main_window_visibility(&coordinator, true).unwrap();
    assert!(*coordinator.is_window_visible.lock().unwrap());
    set_main_window_visibility(&coordinator, false).unwrap();
    assert!(!*coordinator.is_window_visible.lock().unwrap());
}

#[test]
fn target_application_snapshot() {
    let coordinator = ShortcutGlobalState::new();

    assert!(coordinator.target_application_snapshot().is_none());

    let window = ForegroundWindowInfo {
        window_title: Some("Test Window".to_string()),
        process_name: Some("test".to_string()),
        window_handle: Some("handle:123".to_string()),
        focus_handle: Some("focus:456".to_string()),
        window_id: None,
    };
    coordinator.set_target_application(Some(window.clone()));

    let snapshot = coordinator.target_application_snapshot().unwrap();
    assert_eq!(snapshot.window_title, Some("Test Window".to_string()));
}

#[test]
fn target_application_strong_target() {
    let coordinator = ShortcutGlobalState::new();

    // No window → no strong target
    assert!(!target_application_has_strong_target(&coordinator).unwrap());

    // Window with focus handle → strong target
    let window = ForegroundWindowInfo {
        window_title: Some("Test".to_string()),
        process_name: Some("test".to_string()),
        window_handle: Some("handle:123".to_string()),
        focus_handle: Some("focus:456".to_string()),
        window_id: None,
    };
    coordinator.set_target_application(Some(window));
    assert!(target_application_has_strong_target(&coordinator).unwrap());
}

#[test]
fn cancel_clears_sessions() {
    let coordinator = ShortcutGlobalState::new();

    begin_insert_session_atomic(&coordinator, InsertSessionOwner::DirectInsert, None).unwrap();
    assert!(lock_active_session(&coordinator).unwrap().is_some());

    coordinator.cancel();

    assert!(lock_active_session(&coordinator).unwrap().is_none());
}
