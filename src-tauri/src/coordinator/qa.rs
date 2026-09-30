use std::sync::Arc;

use tauri::Emitter;

use crate::coordinator_state::{SessionId, SessionPhase};
use crate::selection::SelectionContext;
use crate::types::CapsuleState;

use super::{
    begin_qa_session, cancel_qa_session, capture_focus_target, capture_frontmost_app, emit_capsule,
    end_qa_session, Inner,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(super) enum QaPhase {
    #[default]
    Idle,
    /// ASR handshake in flight. A stop edge arriving here is only recorded
    /// (`pending_stop`) so the handshake can finish and hand the freshly opened
    /// ASR session to `end_qa_session` — treating it as a normal stop instead of
    /// cancelling the session the user just started.
    Starting,
    Recording,
    Processing,
}

/// Result of the QA startup race check between awaits in [`begin_qa_session`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum QaStartupOutcome {
    /// Handshake finished with no stop edge: the panel is now Recording.
    Started,
    /// Handshake finished while a stop edge was queued: finish immediately.
    PendingStop,
    /// The session was cancelled while the handshake was in flight.
    CancelRaced,
    /// The startup continuation belongs to a superseded session.
    StaleContinuation,
}

/// Record a stop edge that arrived while the QA ASR handshake was in flight.
///
/// Returns `false` when the phase is no longer Starting (the edge belongs to
/// another handler, e.g. the normal Recording stop path).
pub(super) fn request_qa_stop_during_starting(state: &mut QaSessionState) -> bool {
    if state.phase != QaPhase::Starting {
        return false;
    }
    state.pending_stop = true;
    true
}

/// Commit the QA startup continuation once the ASR handshake completes.
///
/// Transitions Starting → Recording and drains a queued stop edge so the caller
/// can run the normal `end_qa_session` path on the already-open ASR session.
pub(super) fn finish_qa_starting_state(
    state: &mut QaSessionState,
    captured_session_id: SessionId,
) -> QaStartupOutcome {
    if state.session_id != captured_session_id {
        return QaStartupOutcome::StaleContinuation;
    }
    if state.cancelled || state.phase != QaPhase::Starting {
        return QaStartupOutcome::CancelRaced;
    }
    state.phase = QaPhase::Recording;
    if std::mem::replace(&mut state.pending_stop, false) {
        QaStartupOutcome::PendingStop
    } else {
        QaStartupOutcome::Started
    }
}

#[derive(Default)]
pub(crate) struct QaSessionState {
    pub(super) phase: QaPhase,
    pub(super) cancelled: bool,
    /// Stop edge received while `phase == Starting` (issue: quick second press
    /// during the ASR handshake cancelled the session instead of stopping it).
    pub(super) pending_stop: bool,
    pub(super) selection: Option<SelectionContext>,
    pub(super) front_app: Option<String>,
    /// The HWND of user's original app when open_qa_panel was called (Windows-only, stored as usize for cross-thread safety).
    /// In begin_qa_session, temporarily restore focus to this before capturing selection, to avoid #466
    /// where QA grabbing foreground causes simulate_copy to run on QA's own webview and capture nothing.
    /// None on non-Windows / non-macOS platforms.
    pub(super) qa_focus_target: Option<usize>,
    /// Used to ignore stale RMS / runtime errors.
    pub(super) session_id: SessionId,
    /// Whether the QA panel is pinned by the user. When pinned=true, does not auto-hide.
    pub(super) pinned: bool,
    /// Whether the panel is visible to the user. Cmd+Shift+; edge toggles this flag;
    /// When the main dictation hotkey (rightOption) edge arrives, this flag determines whether to go QA or dictation.
    /// See issue #118 v2.
    pub(super) panel_visible: bool,
    /// Multi-turn conversation history. Each turn user→assistant adds two messages; cleared when panel closes.
    pub(super) messages: Vec<crate::types::QaChatMessage>,
}

impl QaSessionState {
    /// Whether this session is inside its startup/recording window and can still
    /// accept recorder/ASR resources.
    pub(super) fn accepts_recording_resources(&self, session_id: SessionId) -> bool {
        self.session_id == session_id
            && !self.cancelled
            && matches!(self.phase, QaPhase::Starting | QaPhase::Recording)
    }
}

pub(super) async fn handle_qa_hotkey_pressed(inner: &Arc<Inner>) {
    // QA hotkey (default Cmd+Shift+;) now only toggles panel visibility.
    // Recording / question inside the panel is driven by Option edge (handle_pressed_edge → handle_qa_option_edge).
    let visible = inner.qa.qa_state.lock().panel_visible;
    log::info!("[coord] QA hotkey edge (panel_visible={visible})");
    if visible {
        close_qa_panel(inner);
    } else {
        open_qa_panel(inner);
    }
}

pub(super) async fn handle_qa_option_edge(inner: &Arc<Inner>) {
    let phase = inner.qa.qa_state.lock().phase;
    log::info!("[coord] QA option edge (phase={phase:?})");
    match phase {
        QaPhase::Idle => {
            let _ = begin_qa_session(inner).await;
        }
        // Stop edge during the ASR handshake: queue it; begin_qa_session drains
        // it into the normal stop path once connect() returns. Cancelling here
        // would tear down the ASR session the user is trying to stop normally.
        QaPhase::Starting => {
            let queued = request_qa_stop_during_starting(&mut inner.qa.qa_state.lock());
            if queued {
                log::info!("[coord] QA stop edge during ASR handshake — queued");
            }
        }
        QaPhase::Recording => {
            let _ = end_qa_session(inner).await;
        }
        // Processing phase: ignore additional key press (avoid conflict with ongoing LLM).
        QaPhase::Processing => {}
    }
}

pub(super) fn open_qa_panel(inner: &Arc<Inner>) {
    {
        let mut state = inner.qa.qa_state.lock();
        state.panel_visible = true;
        state.phase = QaPhase::Idle;
        state.cancelled = false;
        state.pending_stop = false;
        state.messages.clear();
        state.selection = None;
        state.front_app = capture_frontmost_app();
        // Capture selection before show_qa_window grabs foreground: each begin_qa_session captures selection fresh;
        // in multi-turn, user may switch to a different app and select new text.
        // Capture this HWND temporarily to restore focus before simulate_copy, so it runs on user's original app. issue #466 focus-dance.
        state.qa_focus_target = capture_focus_target();
    }
    // Only sweep capsule when dictation phase is Idle — clear the "last dictation Done state residual"
    // message / insertedChars so QA's own capsule state starts clean
    // (otherwise capsule UI would erroneously show "pasted 0 chars" reusing last inserted_chars).
    // But if dictation is currently in Recording / Polishing / Inserting / Done toast,
    // forcing emit Idle would wipe user's in-progress feedback or freeze Polishing progress bar.
    // Audit 3.3.4.
    if matches!(inner.session.state.lock().phase, SessionPhase::Idle) {
        emit_capsule(inner, CapsuleState::Idle, 0.0, 0, None, None);
    }
    if let Some(app) = inner.app.lock().clone() {
        crate::window::show_qa_window(&app, "idle");
        let _ = app.emit_to(
            "qa",
            "qa:state",
            serde_json::json!({
                "kind": "idle",
                "messages": [],
            }),
        );
    }
    log::info!("[coord] QA panel opened (awaiting Option to record)");
}

pub(super) fn close_qa_panel(inner: &Arc<Inner>) {
    cancel_qa_session(inner);
    *inner.qa.qa_state.lock() = QaSessionState::default();
    if let Some(app) = inner.app.lock().clone() {
        crate::window::hide_qa_window(&app);
    }
    // Also dismiss the capsule, in case panel closes but capsule is still showing.
    emit_capsule(inner, CapsuleState::Idle, 0.0, 0, None, None);
    log::info!("[coord] QA panel closed, history cleared");
}

#[cfg(test)]
mod tests {
    use super::{
        finish_qa_starting_state, request_qa_stop_during_starting, QaPhase, QaSessionState,
        QaStartupOutcome,
    };
    use crate::coordinator_state::{new_session_id, SessionId};

    fn starting_session() -> (QaSessionState, SessionId) {
        let session_id = new_session_id();
        (
            QaSessionState {
                phase: QaPhase::Starting,
                session_id,
                ..Default::default()
            },
            session_id,
        )
    }

    #[test]
    fn qa_stop_during_starting_is_queued_and_drained_on_handshake_completion() {
        let (mut state, session_id) = starting_session();

        assert!(request_qa_stop_during_starting(&mut state));
        assert!(state.pending_stop);

        assert_eq!(
            finish_qa_starting_state(&mut state, session_id),
            QaStartupOutcome::PendingStop
        );
        assert_eq!(state.phase, QaPhase::Recording);
        assert!(!state.pending_stop, "queued edge must be consumed once");
    }

    #[test]
    fn qa_handshake_completion_without_stop_edge_starts_recording() {
        let (mut state, session_id) = starting_session();

        assert_eq!(
            finish_qa_starting_state(&mut state, session_id),
            QaStartupOutcome::Started
        );
        assert_eq!(state.phase, QaPhase::Recording);
    }

    #[test]
    fn qa_stop_edge_outside_starting_is_left_to_the_recording_handler() {
        for phase in [QaPhase::Idle, QaPhase::Recording, QaPhase::Processing] {
            let mut state = QaSessionState {
                phase,
                ..Default::default()
            };
            assert!(
                !request_qa_stop_during_starting(&mut state),
                "phase={phase:?}"
            );
            assert!(!state.pending_stop, "phase={phase:?}");
        }
    }

    #[test]
    fn qa_handshake_completion_rejects_cancelled_and_stale_sessions() {
        let (mut cancelled, session_id) = starting_session();
        cancelled.cancelled = true;
        assert_eq!(
            finish_qa_starting_state(&mut cancelled, session_id),
            QaStartupOutcome::CancelRaced
        );
        assert_eq!(cancelled.phase, QaPhase::Starting);

        let (mut stale, _) = starting_session();
        assert_eq!(
            finish_qa_starting_state(&mut stale, new_session_id()),
            QaStartupOutcome::StaleContinuation
        );
        assert_eq!(stale.phase, QaPhase::Starting);
    }

    #[test]
    fn qa_session_accepts_resources_only_while_starting_or_recording() {
        let session_id = new_session_id();
        for (phase, cancelled, expected) in [
            (QaPhase::Starting, false, true),
            (QaPhase::Recording, false, true),
            (QaPhase::Idle, false, false),
            (QaPhase::Processing, false, false),
            (QaPhase::Starting, true, false),
        ] {
            let state = QaSessionState {
                phase,
                cancelled,
                session_id,
                ..Default::default()
            };
            assert_eq!(
                state.accepts_recording_resources(session_id),
                expected,
                "phase={phase:?} cancelled={cancelled}"
            );
        }

        let state = QaSessionState {
            phase: QaPhase::Starting,
            session_id,
            ..Default::default()
        };
        assert!(!state.accepts_recording_resources(new_session_id()));
    }
}
