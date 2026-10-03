use std::sync::Arc;

use crate::coordinator_state::SessionPhase;
use crate::types::CapsuleState;

use super::qa_session::{emit_qa_state, finish_qa_terminal_cleanup, publish_qa_terminal};
use super::qa_state::QaPhase;
use super::{begin_qa_session, capture_focus_target, emit_capsule, end_qa_session, Inner};

pub(super) async fn handle_qa_hotkey_pressed(inner: &Arc<Inner>) {
    let visible = inner.qa.qa_state.lock().panel_visible();
    log::info!("[coord] QA hotkey edge (panel_visible={visible})");
    if visible {
        close_qa_panel(inner);
    } else {
        open_qa_panel(inner);
    }
}

pub(super) async fn handle_qa_option_edge(inner: &Arc<Inner>) {
    let phase = inner.qa.qa_state.lock().phase();
    log::info!("[coord] QA option edge (phase={phase:?})");
    match phase {
        QaPhase::Idle => {
            let _ = begin_qa_session(inner).await;
        }
        QaPhase::Starting => {
            if inner.qa.qa_state.lock().request_stop_during_starting() {
                log::info!("[coord] QA stop edge during ASR handshake — queued");
            }
        }
        QaPhase::Recording => {
            let _ = end_qa_session(inner).await;
        }
        QaPhase::Processing | QaPhase::Finishing => {}
    }
}

pub(super) fn open_qa_panel(inner: &Arc<Inner>) {
    let focus_target = capture_focus_target();
    let dictation_idle = inner.session.state.lock().phase == SessionPhase::Idle;
    {
        let mut state = inner.qa.qa_state.lock();
        let Some(event) = state.open_panel(focus_target) else {
            return;
        };
        emit_qa_state(inner, event);
        if dictation_idle {
            emit_capsule(inner, CapsuleState::Idle, 0.0, 0, None, None);
        }
    }
    reconcile_qa_window(inner);
    log::info!("[coord] QA panel opened (awaiting Option to record)");
}

pub(super) fn close_qa_panel(inner: &Arc<Inner>) {
    let terminal = {
        let mut state = inner.qa.qa_state.lock();
        let terminal = state.close_panel();
        if let Some(terminal) = terminal.as_ref() {
            publish_qa_terminal(inner, terminal);
        } else {
            emit_qa_state(inner, serde_json::json!({ "kind": "idle", "messages": [] }));
            emit_capsule(inner, CapsuleState::Idle, 0.0, 0, None, None);
        }
        terminal
    };
    reconcile_qa_window(inner);
    if let Some(terminal) = terminal {
        finish_qa_terminal_cleanup(inner, terminal.cleanup);
    }
    log::info!("[coord] QA panel closed, history cleared");
}

/// Native presentation runs on the main thread and reads the latest panel
/// visibility there. A delayed close must not hide a subsequently opened panel.
fn reconcile_qa_window(inner: &Arc<Inner>) {
    let app = inner.app.lock().clone();
    if let Some(app) = app {
        let inner = Arc::clone(inner);
        let app_for_main = app.clone();
        let _ = app.run_on_main_thread(move || {
            let visible = inner.qa.qa_state.lock().panel_visible();
            if visible {
                crate::window::show_qa_window(&app_for_main);
            } else {
                crate::window::hide_qa_window(&app_for_main);
            }
        });
    }
}
