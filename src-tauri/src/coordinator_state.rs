//! Coordinator's pure state transition layer.
//!
//! This module does not depend on Tauri / audio / system clipboard; it only describes the Rust
//! state machine for dictation sessions. This allows Windows CI to actually run backend unit
//! tests without starting a full Tauri test harness.

use std::time::Instant;

use uuid::Uuid;

pub type SessionId = Uuid;

pub fn new_session_id() -> SessionId {
    Uuid::new_v4()
}

pub fn initial_session_id() -> SessionId {
    Uuid::nil()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionPhase {
    Idle,
    Starting,
    Listening,
    Processing,
    /// Window that has passed the final cancel check and is about to / currently calling inserter.insert.
    /// cancel_session refuses to intervene at this stage: Cmd+V simulation click has started or
    /// been issued, cannot be undone. Forcefully setting cancelled=true won't save it — it would
    /// only cause a strange state where UI shows cancelled but insertion actually happened. See PR
    /// fix for Codex audit HIGH #2.
    Inserting,
}

pub(crate) struct SessionState {
    pub(crate) phase: SessionPhase,
    pub(crate) started_at: Instant,
    /// During Starting phase (ASR handshake in progress), stop edge from user pressing stop
    /// (toggle second press / hold release) → wait for handshake to complete, then if phase=Listening
    /// immediately end_session without losing the edge. issue #51.
    pub(crate) pending_stop: bool,
    /// User pressed Esc to cancel during Processing phase: end_session skips insert at
    /// polish/insert checkpoint + skips history.append. issue #52.
    pub(crate) cancelled: bool,
    pub(crate) focus_target: Option<usize>,
    pub(crate) streaming_target: Option<crate::insert_session::ForegroundWindowInfo>,
    /// New UUID session id generated each time begin_session is called.
    /// recorder error monitor holds captured id; when processing, if it doesn't match current id,
    /// it's a late-arriving error from the previous session and must be dropped, not abort
    /// the current active session.
    pub(crate) session_id: SessionId,
    /// Front app label when user started dictation ("Mail (com.apple.mail)" / Windows window title).
    /// Used as context for LLM polish/translate, letting the model adjust style based on app. See issue #116.
    pub(crate) front_app: Option<String>,
}

impl Default for SessionState {
    fn default() -> Self {
        Self {
            phase: SessionPhase::Idle,
            started_at: Instant::now(),
            pending_stop: false,
            cancelled: false,
            focus_target: None,
            streaming_target: None,
            session_id: initial_session_id(),
            front_app: None,
        }
    }
}

/// begin_session lock transfer: only Idle can transition to Starting, and generates a new session id.
pub(crate) fn begin_session_state(
    state: &mut SessionState,
    focus_target: Option<usize>,
    front_app: Option<String>,
) -> Option<SessionId> {
    if state.phase != SessionPhase::Idle {
        return None;
    }
    state.phase = SessionPhase::Starting;
    state.started_at = Instant::now();
    state.pending_stop = false;
    state.cancelled = false;
    state.focus_target = focus_target;
    state.streaming_target = None;
    state.session_id = new_session_id();
    state.front_app = front_app;
    Some(state.session_id)
}

/// request_stop during Starting only records pending_stop, waits for startup to complete to handle.
pub(crate) fn request_stop_during_starting_state(state: &mut SessionState) -> bool {
    if state.phase != SessionPhase::Starting {
        return false;
    }
    state.pending_stop = true;
    true
}

/// Result of cancel race check between awaits in begin_session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BeginOutcome {
    /// The startup continuation belongs to the old session; must not modify current session state.
    StaleContinuation,
    /// Normal transition to Listening.
    Started,
    /// A pending_stop edge accumulated during Starting phase; should end_session immediately
    /// (hold quickly released / toggle quickly pressed twice).
    PendingStop,
    /// cancel_session triggered during the period (cancelled=true or phase externally changed to Idle).
    /// Must roll back recorder + ASR resources; does not enter Listening.
    CancelRaced,
}

pub(crate) fn finish_starting_session_state(
    state: &mut SessionState,
    session_id: SessionId,
) -> BeginOutcome {
    // ponytail: delegate the race guard to the read-only peek so the guard has one source of truth;
    // commit only adds the Starting→Listening transition + pending_stop drain.
    match startup_race_status(state, session_id) {
        StartupRaceStatus::StaleContinuation => BeginOutcome::StaleContinuation,
        StartupRaceStatus::CancelRaced => BeginOutcome::CancelRaced,
        StartupRaceStatus::ActiveStarting => {
            state.phase = SessionPhase::Listening;
            let pending = std::mem::replace(&mut state.pending_stop, false);
            if pending {
                BeginOutcome::PendingStop
            } else {
                BeginOutcome::Started
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StartupRaceStatus {
    ActiveStarting,
    CancelRaced,
    StaleContinuation,
}

pub(crate) fn startup_race_status(
    state: &SessionState,
    captured_session_id: SessionId,
) -> StartupRaceStatus {
    if state.session_id != captured_session_id {
        StartupRaceStatus::StaleContinuation
    } else if state.cancelled || state.phase != SessionPhase::Starting {
        StartupRaceStatus::CancelRaced
    } else {
        StartupRaceStatus::ActiveStarting
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct CancelDecision {
    pub(crate) phase: SessionPhase,
    pub(crate) session_id: SessionId,
}

/// Accept cancellation once. Idle / Inserting and an already cancelled turn
/// cannot acquire a second cleanup decision.
pub(crate) fn begin_cancel_session_state(state: &mut SessionState) -> Option<CancelDecision> {
    let phase = state.phase;
    if state.cancelled || matches!(phase, SessionPhase::Idle | SessionPhase::Inserting) {
        return None;
    }
    state.cancelled = true;
    Some(CancelDecision {
        phase,
        session_id: state.session_id,
    })
}

/// Lock-in completion after cancel_session external resource cleanup. Processing phase leaves phase
/// to end_session to finish (prevent racing with polish/insert path), but focus_target is the
/// current session's window resource handle; after cancel it should be released regardless of phase
/// to avoid the next session's gap period being contaminated by stale values. See audit 3.3.5.
pub(crate) fn finish_cancel_session_state(state: &mut SessionState, decision: CancelDecision) {
    if state.session_id != decision.session_id || !state.cancelled {
        return;
    }
    state.focus_target = None;
    if decision.phase != SessionPhase::Processing {
        state.phase = SessionPhase::Idle;
    }
}

pub(crate) fn start_processing_if_listening(state: &mut SessionState) -> Option<SessionId> {
    if state.phase != SessionPhase::Listening {
        return None;
    }
    state.phase = SessionPhase::Processing;
    Some(state.session_id)
}

pub(crate) struct RecordingAbort {
    pub(crate) elapsed: u64,
    pub(crate) session_id: SessionId,
}

pub(crate) fn begin_recording_abort_before_restore(
    state: &mut SessionState,
    session_id: SessionId,
) -> Option<RecordingAbort> {
    if state.session_id != session_id
        || state.cancelled
        || !matches!(
            state.phase,
            SessionPhase::Starting | SessionPhase::Listening
        )
    {
        return None;
    }
    state.cancelled = true;
    Some(RecordingAbort {
        elapsed: state.started_at.elapsed().as_millis() as u64,
        session_id: state.session_id,
    })
}

pub(crate) fn publish_abort_idle_after_restore(state: &mut SessionState, session_id: SessionId) {
    if state.session_id == session_id {
        state.phase = SessionPhase::Idle;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session_id(n: u128) -> SessionId {
        Uuid::from_u128(n)
    }

    #[test]
    fn recorder_error_from_old_session_cannot_abort_new_recording() {
        let mut state = SessionState::default();
        let old = begin_session_state(&mut state, None, None).unwrap();
        let decision = begin_cancel_session_state(&mut state).unwrap();
        finish_cancel_session_state(&mut state, decision);
        let new = begin_session_state(&mut state, None, None).unwrap();
        assert!(begin_recording_abort_before_restore(&mut state, old).is_none());
        assert_eq!(state.session_id, new);
        assert_eq!(state.phase, SessionPhase::Starting);
        assert!(!state.cancelled);
    }

    #[test]
    fn cancellation_has_one_cleanup_owner_and_old_cleanup_cannot_end_a_new_turn() {
        let mut state = SessionState::default();
        let old = begin_session_state(&mut state, Some(1), None).unwrap();
        let old_cancel = begin_cancel_session_state(&mut state).unwrap();
        assert!(begin_cancel_session_state(&mut state).is_none());
        assert!(begin_recording_abort_before_restore(&mut state, old).is_none());
        assert_eq!(state.phase, SessionPhase::Starting);
        finish_cancel_session_state(&mut state, old_cancel);

        let new = begin_session_state(&mut state, Some(2), None).unwrap();
        let new_cancel = begin_cancel_session_state(&mut state).unwrap();
        finish_cancel_session_state(&mut state, old_cancel);
        assert_eq!(state.session_id, new);
        assert_eq!(state.phase, SessionPhase::Starting);
        assert_eq!(state.focus_target, Some(2));
        assert!(state.cancelled);

        finish_cancel_session_state(&mut state, new_cancel);
        assert_eq!(state.phase, SessionPhase::Idle);
        assert!(state.focus_target.is_none());
    }

    #[test]
    fn recording_error_owns_cleanup_before_a_later_cancel() {
        let mut state = SessionState::default();
        let id = begin_session_state(&mut state, None, None).unwrap();
        let abort = begin_recording_abort_before_restore(&mut state, id).unwrap();
        assert!(begin_cancel_session_state(&mut state).is_none());
        assert_eq!(state.phase, SessionPhase::Starting);
        publish_abort_idle_after_restore(&mut state, abort.session_id);
        assert_eq!(state.phase, SessionPhase::Idle);
    }

    #[test]
    fn begin_session_enters_starting_and_clears_stale_edges() {
        let mut state = SessionState {
            pending_stop: true,
            cancelled: true,
            ..Default::default()
        };

        let id = begin_session_state(
            &mut state,
            Some(7),
            Some("Terminal (com.apple.Terminal)".into()),
        )
        .unwrap();

        assert_eq!(state.phase, SessionPhase::Starting);
        assert!(!state.pending_stop);
        assert!(!state.cancelled);
        assert_eq!(state.focus_target, Some(7));
        assert_eq!(
            state.front_app.as_deref(),
            Some("Terminal (com.apple.Terminal)")
        );
        assert_eq!(state.session_id, id);
        assert_ne!(id, initial_session_id());
    }

    #[test]
    fn begin_session_ignores_non_idle_phase() {
        let mut state = SessionState {
            phase: SessionPhase::Processing,
            session_id: session_id(99),
            ..Default::default()
        };

        assert!(begin_session_state(&mut state, Some(1), Some("Mail".into())).is_none());

        assert_eq!(state.phase, SessionPhase::Processing);
        assert_eq!(state.session_id, session_id(99));
        assert!(state.focus_target.is_none());
        assert!(state.front_app.is_none());
    }

    #[test]
    fn stop_during_starting_sets_pending_stop_only_for_starting() {
        let mut state = SessionState {
            phase: SessionPhase::Starting,
            ..Default::default()
        };

        assert!(request_stop_during_starting_state(&mut state));
        assert!(state.pending_stop);

        state.phase = SessionPhase::Listening;
        state.pending_stop = false;
        assert!(!request_stop_during_starting_state(&mut state));
        assert!(!state.pending_stop);
    }

    #[test]
    fn finish_starting_is_table_driven_for_pending_cancel_and_stale_edges() {
        let cases = [
            (
                SessionPhase::Starting,
                false,
                false,
                session_id(7),
                BeginOutcome::Started,
                SessionPhase::Listening,
            ),
            (
                SessionPhase::Starting,
                false,
                true,
                session_id(7),
                BeginOutcome::PendingStop,
                SessionPhase::Listening,
            ),
            (
                SessionPhase::Starting,
                true,
                false,
                session_id(7),
                BeginOutcome::CancelRaced,
                SessionPhase::Starting,
            ),
            (
                SessionPhase::Idle,
                false,
                false,
                session_id(7),
                BeginOutcome::CancelRaced,
                SessionPhase::Idle,
            ),
            (
                SessionPhase::Starting,
                false,
                false,
                session_id(8),
                BeginOutcome::StaleContinuation,
                SessionPhase::Starting,
            ),
        ];

        for (phase, cancelled, pending_stop, actual_id, expected, expected_phase) in cases {
            let mut state = SessionState {
                phase,
                cancelled,
                pending_stop,
                session_id: actual_id,
                ..Default::default()
            };

            assert_eq!(
                finish_starting_session_state(&mut state, session_id(7)),
                expected,
                "phase={phase:?} cancelled={cancelled} pending_stop={pending_stop} actual_id={actual_id}"
            );
            assert_eq!(state.phase, expected_phase);
            if expected == BeginOutcome::PendingStop {
                assert!(!state.pending_stop);
            }
        }
    }

    #[test]
    fn cancel_session_state_machine_is_table_driven() {
        let cases = [
            (SessionPhase::Idle, SessionPhase::Idle, false),
            (SessionPhase::Starting, SessionPhase::Idle, true),
            (SessionPhase::Listening, SessionPhase::Idle, true),
            (SessionPhase::Processing, SessionPhase::Processing, true),
            (SessionPhase::Inserting, SessionPhase::Inserting, false),
        ];

        for (initial, expected_phase, expected_cancelled) in cases {
            let mut state = SessionState {
                phase: initial,
                cancelled: false,
                focus_target: Some(1),
                session_id: session_id(42),
                ..Default::default()
            };

            if let Some(decision) = begin_cancel_session_state(&mut state) {
                finish_cancel_session_state(&mut state, decision);
            }

            assert_eq!(state.phase, expected_phase, "initial={initial:?}");
            assert_eq!(state.cancelled, expected_cancelled, "initial={initial:?}");
            // Any phase accepted by begin_cancel_session_state (i.e. non-Idle/Inserting)
            // should clear focus_target, including Processing — this is a regression guard for audit 3.3.5.
            if expected_cancelled {
                assert!(
                    state.focus_target.is_none(),
                    "focus_target should clear after cancel, initial={initial:?}"
                );
            } else {
                assert_eq!(
                    state.focus_target,
                    Some(1),
                    "rejected cancel must not touch focus_target, initial={initial:?}"
                );
            }
        }
    }

    #[test]
    fn stop_dictation_from_listening_enters_processing_once() {
        let mut state = SessionState {
            phase: SessionPhase::Listening,
            session_id: session_id(123),
            ..Default::default()
        };

        assert_eq!(
            start_processing_if_listening(&mut state),
            Some(session_id(123))
        );
        assert_eq!(state.phase, SessionPhase::Processing);
        assert_eq!(start_processing_if_listening(&mut state), None);
        assert_eq!(state.phase, SessionPhase::Processing);
    }

    #[test]
    fn startup_race_check_is_table_driven_for_begin_session_edges() {
        let cases = [
            (
                SessionPhase::Starting,
                false,
                session_id(7),
                StartupRaceStatus::ActiveStarting,
            ),
            (
                SessionPhase::Starting,
                true,
                session_id(7),
                StartupRaceStatus::CancelRaced,
            ),
            (
                SessionPhase::Idle,
                false,
                session_id(7),
                StartupRaceStatus::CancelRaced,
            ),
            (
                SessionPhase::Listening,
                false,
                session_id(7),
                StartupRaceStatus::CancelRaced,
            ),
            (
                SessionPhase::Starting,
                false,
                session_id(8),
                StartupRaceStatus::StaleContinuation,
            ),
        ];

        for (phase, cancelled, actual_session_id, expected) in cases {
            let state = SessionState {
                phase,
                cancelled,
                session_id: actual_session_id,
                ..Default::default()
            };

            assert_eq!(
                startup_race_status(&state, session_id(7)),
                expected,
                "phase={phase:?} cancelled={cancelled} actual_session={actual_session_id}"
            );
        }
    }

    #[test]
    fn recording_abort_keeps_session_non_idle_until_restore_can_run() {
        let mut state = SessionState {
            phase: SessionPhase::Listening,
            cancelled: false,
            session_id: session_id(7),
            ..Default::default()
        };

        let captured_session_id = state.session_id;
        let abort = begin_recording_abort_before_restore(&mut state, captured_session_id).unwrap();

        assert_eq!(abort.session_id, session_id(7));
        assert!(state.cancelled);
        assert_eq!(state.phase, SessionPhase::Listening);

        publish_abort_idle_after_restore(&mut state, abort.session_id);

        assert_eq!(state.phase, SessionPhase::Idle);
    }

    #[test]
    fn recording_abort_is_noop_after_prior_cancel_or_idle() {
        let cases = [
            (SessionPhase::Idle, false),
            (SessionPhase::Processing, false),
            (SessionPhase::Listening, true),
        ];

        for (phase, cancelled) in cases {
            let mut state = SessionState {
                phase,
                cancelled,
                ..Default::default()
            };

            let captured_session_id = state.session_id;
            assert!(
                begin_recording_abort_before_restore(&mut state, captured_session_id).is_none()
            );
            assert_eq!(state.phase, phase);
            assert_eq!(state.cancelled, cancelled);
        }
    }
}
