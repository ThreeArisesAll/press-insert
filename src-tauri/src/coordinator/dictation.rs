use std::sync::atomic::Ordering;
use std::sync::Arc;

use crate::types::HotkeyMode;

use super::qa::handle_qa_option_edge;
use super::*;

/// Minimum interval between hotkey edges. Consecutive presses below this threshold are treated as
/// accidental and discarded — avoids empty transcription errors and ASR session resource contention
/// caused by microswitch bounce / user accidentally double-pressing.
const HOTKEY_DEBOUNCE: std::time::Duration = std::time::Duration::from_millis(250);

pub(super) async fn handle_pressed_edge(inner: &Arc<Inner>) {
    let was_held = inner
        .hotkeys
        .hotkey_trigger_held
        .swap(true, Ordering::SeqCst);
    if !was_held {
        // Debounce: adjacent edges < HOTKEY_DEBOUNCE are discarded directly, logged for troubleshooting.
        // Complements `hotkey_trigger_held`: held prevents press-without-release, this check prevents
        // press-release-press too fast. Each valid edge updates the timestamp.
        let now = std::time::Instant::now();
        let too_soon = {
            let mut last = inner.hotkeys.last_hotkey_dispatch_at.lock();
            let drop = matches!(*last, Some(t) if now.duration_since(t) < HOTKEY_DEBOUNCE);
            if !drop {
                *last = Some(now);
            }
            drop
        };
        if too_soon {
            log::info!(
                "[coord] hotkey pressed edge debounced (< {} ms since last dispatch)",
                HOTKEY_DEBOUNCE.as_millis()
            );
            return;
        }

        if edge_routes_to_qa(inner) {
            handle_qa_option_edge(inner).await;
        } else {
            handle_pressed(inner).await;
        }
    }
}

pub(super) async fn handle_pressed(inner: &Arc<Inner>) {
    let mode = inner.stores.prefs.get().dictation_hotkey_mode;
    let phase = inner.session.state.lock().phase;
    log::info!("[coord] hotkey pressed (mode={mode:?}, phase={phase:?})");
    match (mode, phase) {
        (HotkeyMode::Toggle, SessionPhase::Idle) => {
            // Cooldown check: prohibit re-activation shortly after end_session just finished,
            // avoids third consecutive press misfire (capsule still in exit animation cycle, issue #545).
            let now = std::time::Instant::now();
            let on_cooldown = inner
                .session
                .session_cooldown_until
                .lock()
                .map(|deadline| now < deadline)
                .unwrap_or(false);
            if on_cooldown {
                log::info!(
                    "[coord] toggle activation blocked by cooldown (session still winding down)"
                );
                return;
            }
            let _ = begin_session(inner).await;
        }
        (HotkeyMode::Toggle, SessionPhase::Listening) => {
            let _ = end_session(inner).await;
        }
        (HotkeyMode::Hold, SessionPhase::Idle) => {
            let _ = begin_session(inner).await;
        }
        // Toggle mode second press during Starting → user wants to stop.
        // Cannot directly end_session (ASR session not ready yet), store edge, trigger after handshake completes.
        (HotkeyMode::Toggle, SessionPhase::Starting) => {
            request_stop_during_starting(inner, "toggle stop edge");
        }
        _ => {}
    }
}

pub(super) async fn handle_released_edge(inner: &Arc<Inner>) {
    let was_held = inner
        .hotkeys
        .hotkey_trigger_held
        .swap(false, Ordering::SeqCst);
    if was_held {
        if edge_routes_to_qa(inner) {
            return;
        }
        handle_released(inner).await;
    }
}

pub(super) async fn handle_released(inner: &Arc<Inner>) {
    let mode = inner.stores.prefs.get().dictation_hotkey_mode;
    let phase = inner.session.state.lock().phase;
    log::info!("[coord] hotkey released (mode={mode:?}, phase={phase:?})");
    match (mode, phase) {
        (HotkeyMode::Hold, SessionPhase::Listening) => {
            let _ = end_session(inner).await;
        }
        // Hold mode release during Starting → user wants to stop; handshake completes then end.
        (HotkeyMode::Hold, SessionPhase::Starting) => {
            request_stop_during_starting(inner, "hold release edge");
        }
        // Toggle release is a no-op; the next press stops the session.
        _ => {}
    }
}

/// Edges route to QA when its panel is visible AND no dictation session is active.
/// An active dictation session always takes priority — otherwise QA would grab the same
/// microphone, causing double-capture on PipeWire or cpal refusal on macOS/Windows (audit 3.3.1).
fn edge_routes_to_qa(inner: &Arc<Inner>) -> bool {
    inner.qa.qa_state.lock().panel_visible()
        && matches!(inner.session.state.lock().phase, SessionPhase::Idle)
}
