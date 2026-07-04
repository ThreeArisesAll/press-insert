//! Tests for InsertCoordinator state machine.

use super::{InsertCoordinator, InsertPhase, InsertPhaseEvent, ShortcutGlobalState};
use crate::insert_session::{ForegroundWindowInfo, InsertSessionOwner};

#[test]
fn new_coordinator_starts_idle() {
    let coordinator = InsertCoordinator::new();
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);
}

#[test]
fn phase_transitions_through_full_pipeline() {
    let coordinator = InsertCoordinator::new();

    coordinator.begin_clipboard_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingClipboard);

    coordinator.begin_clipboard_wait();
    assert_eq!(
        coordinator.current_phase(),
        InsertPhase::WaitingClipboardReady
    );

    coordinator.begin_focus_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingFocus);

    coordinator.begin_inserting();
    assert_eq!(coordinator.current_phase(), InsertPhase::Inserting);

    coordinator.begin_restoring();
    assert_eq!(coordinator.current_phase(), InsertPhase::Restoring);

    coordinator.reset_to_idle();
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);
}

#[test]
fn cancel_returns_to_idle() {
    let coordinator = InsertCoordinator::new();
    coordinator.begin_clipboard_prepare();
    coordinator.cancel();
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);
}

#[test]
fn error_returns_to_idle() {
    let coordinator = InsertCoordinator::new();
    // Go through the full pipeline to reach Inserting state
    coordinator.begin_clipboard_prepare();
    coordinator.begin_clipboard_wait();
    coordinator.begin_focus_prepare();
    coordinator.begin_inserting();
    coordinator.error("paste failed");
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);
}

#[test]
fn session_lifecycle() {
    let coordinator = InsertCoordinator::new();

    // No session initially
    assert!(coordinator.active_session().unwrap().is_none());

    // Begin a session
    coordinator
        .begin_session(InsertSessionOwner::MainWindow, None)
        .unwrap();
    let session = coordinator.active_session().unwrap().unwrap();
    assert_eq!(session.owner, InsertSessionOwner::MainWindow);

    // Clear the session
    coordinator
        .clear_session(InsertSessionOwner::MainWindow)
        .unwrap();
    assert!(coordinator.active_session().unwrap().is_none());
}

#[test]
fn conflict_detection() {
    let coordinator = InsertCoordinator::new();

    // Begin Main Window session
    coordinator
        .begin_session(InsertSessionOwner::MainWindow, None)
        .unwrap();

    // Direct Insert should conflict
    let result = coordinator.ensure_session_available(InsertSessionOwner::DirectInsert);
    assert!(result.is_err());

    // Main Window should not conflict with itself
    let result = coordinator.ensure_session_available(InsertSessionOwner::MainWindow);
    assert!(result.is_ok());
}

#[test]
fn prepare_direct_insert_blocked_by_main_window() {
    let coordinator = InsertCoordinator::new();

    // Begin Main Window session
    coordinator
        .begin_session(InsertSessionOwner::MainWindow, None)
        .unwrap();
    coordinator.set_window_visible(true).unwrap();

    // Prepare Direct Insert should now return a conflict error
    let error = coordinator
        .prepare_direct_insert_session(None)
        .expect_err("direct insert should be blocked by main window session");

    assert!(
        error.contains("Main window input flow is active"),
        "error should mention main window conflict, got: {error}"
    );

    // Main Window session should remain unchanged
    let session = coordinator.active_session().unwrap().unwrap();
    assert_eq!(session.owner, InsertSessionOwner::MainWindow);
    assert!(coordinator.is_window_visible());
}

#[test]
fn window_visibility_tracking() {
    let coordinator = InsertCoordinator::new();

    assert!(!coordinator.is_window_visible());
    coordinator.set_window_visible(true).unwrap();
    assert!(coordinator.is_window_visible());
    coordinator.set_window_visible(false).unwrap();
    assert!(!coordinator.is_window_visible());
}

#[test]
fn previous_window_snapshot() {
    let coordinator = InsertCoordinator::new();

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
    let coordinator = InsertCoordinator::new();

    coordinator
        .begin_session(InsertSessionOwner::MainWindow, None)
        .unwrap();
    coordinator.set_window_visible(true).unwrap();

    coordinator.end_main_window_input_flow().unwrap();

    assert!(!coordinator.is_window_visible());
    assert!(coordinator.active_session().unwrap().is_none());
}

#[test]
fn previous_window_strong_target() {
    let coordinator = InsertCoordinator::new();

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
    assert_eq!(state.current_phase(), InsertPhase::Idle);
    assert!(state.active_session().unwrap().is_none());
    assert!(!state.is_window_visible());
}

#[test]
fn happy_path_direct_insert() {
    let coordinator = InsertCoordinator::new();

    // Begin a Direct Insert session
    coordinator
        .begin_session(InsertSessionOwner::DirectInsert, None)
        .unwrap();

    // Full pipeline with session active
    coordinator.begin_clipboard_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingClipboard);

    coordinator.begin_clipboard_wait();
    assert_eq!(
        coordinator.current_phase(),
        InsertPhase::WaitingClipboardReady
    );

    coordinator.begin_focus_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingFocus);

    coordinator.begin_inserting();
    assert_eq!(coordinator.current_phase(), InsertPhase::Inserting);

    coordinator.begin_restoring();
    assert_eq!(coordinator.current_phase(), InsertPhase::Restoring);

    coordinator.reset_to_idle();
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);

    // Session should still be active (cleanup is RAII guard's job)
    let session = coordinator.active_session().unwrap().unwrap();
    assert_eq!(session.owner, InsertSessionOwner::DirectInsert);
}

#[test]
fn clipboard_write_failure_recovery() {
    let coordinator = InsertCoordinator::new();

    // Simulate: clipboard prepare → clipboard wait → error during clipboard write
    coordinator.begin_clipboard_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingClipboard);

    coordinator.begin_clipboard_wait();
    assert_eq!(
        coordinator.current_phase(),
        InsertPhase::WaitingClipboardReady
    );

    // Clipboard write fails
    coordinator.error("Failed to copy to clipboard: permission denied");
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);

    // Should be able to start a new insert after recovery
    coordinator.begin_clipboard_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingClipboard);
    coordinator.reset_to_idle();
}

#[test]
fn focus_timeout_recovery() {
    let coordinator = InsertCoordinator::new();

    // Simulate: progressed to focus preparation, then timeout
    coordinator.begin_clipboard_prepare();
    coordinator.begin_clipboard_wait();
    coordinator.begin_focus_prepare();
    assert_eq!(coordinator.current_phase(), InsertPhase::PreparingFocus);

    // Focus timeout → error recovery
    coordinator.error("Focus stability window timed out");
    assert_eq!(coordinator.current_phase(), InsertPhase::Idle);

    // Coordinator should be fully reusable
    assert!(coordinator.active_session().unwrap().is_none());
}

#[test]
fn direct_idle_only_from_preparing_clipboard_restoring_cancelled_error() {
    use InsertPhase::*;

    // Early-exit: PreparingClipboard → Idle is legal
    assert!(InsertCoordinator::is_valid_transition(
        PreparingClipboard,
        Idle
    ));
    // Normal completion: Restoring → Idle is legal
    assert!(InsertCoordinator::is_valid_transition(Restoring, Idle));
    // Recovery: Cancelled → Idle and Error → Idle are legal
    assert!(InsertCoordinator::is_valid_transition(Cancelled, Idle));
    assert!(InsertCoordinator::is_valid_transition(Error, Idle));

    // Direct jump from mid-pipeline phases to Idle is NOT legal —
    // recovery must route through Cancelled or Error.
    assert!(!InsertCoordinator::is_valid_transition(
        WaitingClipboardReady,
        Idle
    ));
    assert!(!InsertCoordinator::is_valid_transition(
        PreparingFocus,
        Idle
    ));
    assert!(!InsertCoordinator::is_valid_transition(Inserting, Idle));
}

#[test]
fn phase_event_serialization() {
    let event = InsertPhaseEvent {
        phase: InsertPhase::PreparingClipboard,
        owner: Some(InsertSessionOwner::MainWindow),
        elapsed_ms: 42,
        detail: None,
    };

    let json = serde_json::to_string(&event).unwrap();
    assert!(json.contains("preparingClipboard"));
    assert!(json.contains("mainWindow"));
    assert!(json.contains("42"));
}
