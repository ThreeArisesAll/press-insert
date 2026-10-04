//! Global hotkey listener for combo-style shortcut keys.
//!
//! Parallel to `hotkey.rs` (modifier-only dictation hotkey) — when user selects a custom combo
//! key (e.g., `Cmd+Shift+D`), it is registered using the `global-hotkey` crate.
//!
//! Forwards **both Pressed and Released edge events** to support Hold (press-and-hold-to-talk)
//! mode. Callers that only care about Pressed (e.g., QA hotkey) simply ignore Released.
//!
//! Shares the process-level manager / event receiver with all hotkey consumers via `global_hotkey_runtime`.

use std::sync::mpsc::{Receiver, Sender};
use std::sync::Arc;

use global_hotkey::hotkey::HotKey;
use global_hotkey::{GlobalHotKeyEvent, HotKeyState};
use parking_lot::Mutex;

use crate::global_hotkey_runtime::{GlobalHotkeyRuntime, RegisteredHotkey};

#[derive(Debug, Clone, Copy)]
pub enum ComboHotkeyEvent {
    /// User pressed the configured combo key.
    Pressed,
    /// User released the configured combo key (used to end recording in Hold mode).
    Released,
}

#[derive(Debug, thiserror::Error)]
pub enum ComboHotkeyError {
    #[error("Failed to register global hotkey: {0}")]
    RegisterFailed(String),
    #[error("Failed to initialize global hotkey manager: {0}")]
    ManagerInitFailed(String),
}

/// Global hotkey listener for combo-style shortcut keys. Unregisters on `Drop`.
///
/// Internally uses the `global-hotkey` crate; the event forwarding thread holds a shared `Sender`.
/// Forwards both Pressed **and** Released edge events.
pub struct ComboHotkeyMonitor {
    inner: Arc<Inner>,
}

struct Inner {
    registered: Mutex<Option<RegisteredHotkey>>,
    tx: Sender<ComboHotkeyEvent>,
}

// global-hotkey 0.6's GlobalHotKeyManager internally holds HHOOK / window handle and other
// `*mut c_void` on Windows; the crate doesn't mark them Send/Sync.
unsafe impl Send for Inner {}
unsafe impl Sync for Inner {}

impl ComboHotkeyMonitor {
    /// Start the listener and register a combo key. `tx` receives an event on each press/release edge.
    ///
    /// **Note**: The `global-hotkey` crate requires the manager to be constructed on the main
    /// thread on macOS. The caller must ensure this is triggered from the main thread.
    pub fn start(hotkey: HotKey, tx: Sender<ComboHotkeyEvent>) -> Result<Self, ComboHotkeyError> {
        let registered = register_and_forward(hotkey, &tx)?;
        Ok(Self {
            inner: Arc::new(Inner {
                registered: Mutex::new(Some(registered)),
                tx,
            }),
        })
    }

    /// Replace the currently registered combo key (when user changed it in Settings).
    pub fn update_binding(&self, next: HotKey) -> Result<(), ComboHotkeyError> {
        let mut current = self.inner.registered.lock();
        if let Some(prev) = current.as_ref() {
            if prev.hotkey() == next {
                return Ok(());
            }
        }
        let registered = register_and_forward(next, &self.inner.tx)?;
        *current = Some(registered);
        Ok(())
    }
}

impl Drop for ComboHotkeyMonitor {
    fn drop(&mut self) {
        self.inner.registered.lock().take();
    }
}

/// Register `hotkey` with the shared runtime and spawn the forward thread draining its
/// dedicated event channel into `tx`. The runtime already routes by hotkey id into a per-key
/// channel (`global_hotkey_runtime::dispatch`), so no per-consumer id filter is needed here.
fn register_and_forward(
    hotkey: global_hotkey::hotkey::HotKey,
    tx: &Sender<ComboHotkeyEvent>,
) -> Result<RegisteredHotkey, ComboHotkeyError> {
    let runtime = GlobalHotkeyRuntime::shared()
        .map_err(|e| ComboHotkeyError::ManagerInitFailed(e.to_string()))?;
    let (registered, rx) = runtime
        .register(hotkey)
        .map_err(|e| ComboHotkeyError::RegisterFailed(e.to_string()))?;
    let tx = tx.clone();
    std::thread::Builder::new()
        .name("press-insert-combo-hotkey-forward".into())
        .spawn(move || forward_loop(rx, tx))
        .map_err(|e| ComboHotkeyError::RegisterFailed(format!("spawn forward thread: {e}")))?;
    Ok(registered)
}

fn forward_loop(rx: Receiver<GlobalHotKeyEvent>, tx: Sender<ComboHotkeyEvent>) {
    while let Ok(event) = rx.recv() {
        let hotkey_event = match event.state() {
            HotKeyState::Pressed => ComboHotkeyEvent::Pressed,
            HotKeyState::Released => ComboHotkeyEvent::Released,
        };
        if let Err(e) = tx.send(hotkey_event) {
            log::warn!("[hotkey] event dispatch failed: {e}");
            break;
        }
    }
    log::info!("[hotkey] forward thread exited");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forward_loop_maps_state_and_exits_on_close() {
        let (event_tx, event_rx) = std::sync::mpsc::channel();
        let (out_tx, out_rx) = std::sync::mpsc::channel();

        event_tx
            .send(GlobalHotKeyEvent {
                id: 1,
                state: HotKeyState::Pressed,
            })
            .unwrap();
        event_tx
            .send(GlobalHotKeyEvent {
                id: 1,
                state: HotKeyState::Released,
            })
            .unwrap();
        drop(event_tx);

        forward_loop(event_rx, out_tx);

        assert!(matches!(out_rx.recv().unwrap(), ComboHotkeyEvent::Pressed));
        assert!(matches!(out_rx.recv().unwrap(), ComboHotkeyEvent::Released));
        assert!(out_rx.try_recv().is_err());
    }
}
