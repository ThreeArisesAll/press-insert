use std::sync::Arc;

use tauri::Emitter;

use crate::coordinator_state::{initial_session_id, SessionId, SessionPhase};
use crate::selection::SelectionContext;
use crate::types::CapsuleState;

use super::{
    begin_qa_session, cancel_qa_session, capture_focus_target, capture_frontmost_app, emit_capsule,
    end_qa_session, Inner,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum QaPhase {
    Idle,
    Recording,
    Processing,
}

pub(super) struct QaSessionState {
    pub(super) phase: QaPhase,
    pub(super) cancelled: bool,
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

impl Default for QaSessionState {
    fn default() -> Self {
        Self {
            phase: QaPhase::Idle,
            cancelled: false,
            selection: None,
            front_app: None,
            qa_focus_target: None,
            session_id: initial_session_id(),
            pinned: false,
            panel_visible: false,
            messages: Vec::new(),
        }
    }
}

pub(super) async fn handle_qa_hotkey_pressed(inner: &Arc<Inner>) {
    // QA hotkey (default Cmd+Shift+;) now only toggles panel visibility.
    // Recording / question inside the panel is driven by Option edge (handle_pressed_edge → handle_qa_option_edge).
    let visible = inner.qa_state.lock().panel_visible;
    log::info!("[coord] QA hotkey edge (panel_visible={visible})");
    if visible {
        close_qa_panel(inner);
    } else {
        open_qa_panel(inner);
    }
}

pub(super) async fn handle_qa_option_edge(inner: &Arc<Inner>) {
    let phase = inner.qa_state.lock().phase;
    log::info!("[coord] QA option edge (phase={phase:?})");
    match phase {
        QaPhase::Idle => {
            let _ = begin_qa_session(inner).await;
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
        let mut state = inner.qa_state.lock();
        state.panel_visible = true;
        state.phase = QaPhase::Idle;
        state.cancelled = false;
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
    let dictation_idle = matches!(inner.state.lock().phase, SessionPhase::Idle);
    if dictation_idle {
        emit_capsule(inner, CapsuleState::Idle, 0.0, 0, None, None);
    }
    if let Some(app) = inner.app.lock().clone() {
        crate::show_qa_window(&app, "idle");
        let _ = app.emit_to(
            "qa",
            "qa:state",
            serde_json::json!({
                "kind": "idle",
                "messages": Vec::<crate::types::QaChatMessage>::new(),
            }),
        );
    }
    log::info!("[coord] QA panel opened (awaiting Option to record)");
}

pub(super) fn close_qa_panel(inner: &Arc<Inner>) {
    cancel_qa_session(inner);
    {
        let mut state = inner.qa_state.lock();
        state.panel_visible = false;
        state.pinned = false;
        state.messages.clear();
        state.selection = None;
        state.front_app = None;
        state.qa_focus_target = None;
        state.phase = QaPhase::Idle;
        state.cancelled = false;
    }
    if let Some(app) = inner.app.lock().clone() {
        crate::hide_qa_window(&app);
    }
    // Also dismiss the capsule, in case panel closes but capsule is still showing.
    emit_capsule(inner, CapsuleState::Idle, 0.0, 0, None, None);
    log::info!("[coord] QA panel closed, history cleared");
}

#[cfg(test)]
mod tests {
    // issue #609 F-05: add unit tests for zero-coverage pure logic. QaSessionState::default() initial invariants
    // are the starting point for open/close panel, begin/end session state machine; any field default drift
    // (e.g. panel_visible defaulting to true, messages non-empty) would cause QA flow behavior to break.
    use super::{QaPhase, QaSessionState};

    #[test]
    fn qa_session_state_default_starts_idle_and_clean() {
        let st = QaSessionState::default();
        assert_eq!(st.phase, QaPhase::Idle);
        assert!(!st.cancelled);
        assert!(st.selection.is_none());
        assert!(st.front_app.is_none());
        assert!(st.qa_focus_target.is_none());
        assert!(!st.pinned, "新建会话不应处于 pinned");
        assert!(!st.panel_visible, "浮窗默认不可见，等用户 toggle");
        assert!(st.messages.is_empty(), "新建会话历史必须为空");
    }
}
