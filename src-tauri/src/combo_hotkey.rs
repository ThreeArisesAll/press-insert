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

use global_hotkey::{GlobalHotKeyEvent, HotKeyState};
use parking_lot::Mutex;

use crate::global_hotkey_runtime::{GlobalHotkeyRuntime, RegisteredHotkey};
use crate::shortcut_binding::{parse_global_hotkey, ShortcutBindingError};
use crate::types::ShortcutBinding;

#[derive(Debug, Clone, Copy)]
pub enum HotkeyEvent {
    /// User pressed the configured combo key.
    Pressed,
    /// User released the configured combo key (used to end recording in Hold mode).
    Released,
}

// Backward-compat aliases.
pub type ComboHotkeyEvent = HotkeyEvent;

#[derive(Debug, thiserror::Error)]
pub enum HotkeyError {
    #[error("Unsupported modifier: {0}")]
    UnsupportedModifier(String),
    #[error("Unsupported key: {0}")]
    UnsupportedKey(String),
    #[error("Failed to register global hotkey: {0}")]
    RegisterFailed(String),
    #[error("Failed to initialize global hotkey manager: {0}")]
    ManagerInitFailed(String),
}

/// Backward-compat alias.
pub type ComboHotkeyError = HotkeyError;

/// Global hotkey listener for combo-style shortcut keys. Unregisters on `Drop`.
///
/// Internally uses the `global-hotkey` crate; the event forwarding thread holds a shared `Sender`.
/// Forwards both Pressed **and** Released edge events.
pub struct GlobalHotkeyMonitor {
    inner: Arc<Inner>,
}

struct Inner {
    registered: Mutex<Option<RegisteredHotkey>>,
    tx: Sender<HotkeyEvent>,
}

// global-hotkey 0.6's GlobalHotKeyManager internally holds HHOOK / window handle and other
// `*mut c_void` on Windows; the crate doesn't mark them Send/Sync. Same as qa_hotkey.rs.
unsafe impl Send for Inner {}
unsafe impl Sync for Inner {}

/// Backward-compat alias.
pub type ComboHotkeyMonitor = GlobalHotkeyMonitor;

impl GlobalHotkeyMonitor {
    /// Start the listener and register a combo key. `tx` receives an event on each press/release edge.
    ///
    /// **Note**: The `global-hotkey` crate requires the manager to be constructed on the main
    /// thread on macOS. The caller must ensure this is triggered from the main thread.
    pub fn start(binding: ShortcutBinding, tx: Sender<HotkeyEvent>) -> Result<Self, HotkeyError> {
        let runtime = GlobalHotkeyRuntime::shared()
            .map_err(|e| ComboHotkeyError::ManagerInitFailed(e.to_string()))?;

        let hotkey = parse_binding(&binding)?;
        let (registered, rx) = runtime
            .register(hotkey)
            .map_err(|e| ComboHotkeyError::RegisterFailed(e.to_string()))?;

        // runtime dispatches by hotkey id; keep the id check here as a defense line,
        // in case a future mis-routing connects process-level events back to the wrong hotkey.
        let hotkey_id = registered.hotkey().id();
        let tx_for_thread = tx.clone();
        std::thread::Builder::new()
            .name("press-insert-combo-hotkey-forward".into())
            .spawn(move || forward_loop(hotkey_id, rx, tx_for_thread))
            .map_err(|e| ComboHotkeyError::RegisterFailed(format!("spawn forward thread: {e}")))?;

        Ok(Self {
            inner: Arc::new(Inner {
                registered: Mutex::new(Some(registered)),
                tx,
            }),
        })
    }

    /// Replace the currently registered combo key (when user changed it in Settings).
    pub fn update_binding(&self, binding: ShortcutBinding) -> Result<(), HotkeyError> {
        let next = parse_binding(&binding)?;
        let mut current = self.inner.registered.lock();
        if let Some(prev) = current.as_ref() {
            if prev.hotkey() == next {
                return Ok(());
            }
        }
        let runtime = GlobalHotkeyRuntime::shared()
            .map_err(|e| ComboHotkeyError::ManagerInitFailed(e.to_string()))?;
        let (registered, rx) = runtime
            .register(next)
            .map_err(|e| ComboHotkeyError::RegisterFailed(e.to_string()))?;
        let hotkey_id = registered.hotkey().id();
        std::thread::Builder::new()
            .name("press-insert-combo-hotkey-forward".into())
            .spawn({
                let tx = self.inner.tx.clone();
                move || forward_loop(hotkey_id, rx, tx)
            })
            .map_err(|e| ComboHotkeyError::RegisterFailed(format!("spawn forward thread: {e}")))?;
        *current = Some(registered);
        Ok(())
    }
}

impl Drop for ComboHotkeyMonitor {
    fn drop(&mut self) {
        self.inner.registered.lock().take();
    }
}

fn forward_loop(hotkey_id: u32, rx: Receiver<GlobalHotKeyEvent>, tx: Sender<HotkeyEvent>) {
    while let Ok(event) = rx.recv() {
        if event.id() != hotkey_id {
            continue;
        }
        let hotkey_event = match event.state() {
            HotKeyState::Pressed => HotkeyEvent::Pressed,
            HotKeyState::Released => HotkeyEvent::Released,
        };
        if let Err(e) = tx.send(hotkey_event) {
            log::warn!("[hotkey] event dispatch failed: {e}");
            break;
        }
    }
    log::info!("[hotkey] forward thread exited");
}

/// Test if a combo key can be registered (does not actually register, only validates format).
pub fn validate_binding(binding: &ShortcutBinding) -> Result<(), HotkeyError> {
    parse_binding(binding)?;
    Ok(())
}

fn parse_binding(binding: &ShortcutBinding) -> Result<global_hotkey::hotkey::HotKey, HotkeyError> {
    parse_global_hotkey(binding).map_err(|e| match e {
        ShortcutBindingError::UnsupportedModifier(m) => HotkeyError::UnsupportedModifier(m),
        ShortcutBindingError::UnsupportedKey(k) => HotkeyError::UnsupportedKey(k),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use global_hotkey::hotkey::{Code, Modifiers};

    #[test]
    fn parse_cmd_shift_d() {
        let binding = ShortcutBinding {
            primary: "D".into(),
            modifiers: vec!["cmd".into(), "shift".into()],
        };
        let parsed = parse_binding(&binding).expect("binding parses");
        #[cfg(target_os = "windows")]
        assert!(parsed.mods.contains(Modifiers::CONTROL));
        #[cfg(not(target_os = "windows"))]
        assert!(parsed.mods.contains(Modifiers::SUPER));
        assert!(parsed.mods.contains(Modifiers::SHIFT));
        assert_eq!(parsed.key, Code::KeyD);
    }

    #[test]
    fn parse_ctrl_shift_space() {
        let binding = ShortcutBinding {
            primary: "Space".into(),
            modifiers: vec!["ctrl".into(), "shift".into()],
        };
        let parsed = parse_binding(&binding).expect("binding parses");
        assert!(parsed.mods.contains(Modifiers::CONTROL));
        assert!(parsed.mods.contains(Modifiers::SHIFT));
        assert_eq!(parsed.key, Code::Space);
    }

    #[test]
    fn unsupported_modifier_rejected() {
        let binding = ShortcutBinding {
            primary: "D".into(),
            modifiers: vec!["hyper".into()],
        };
        assert!(matches!(
            parse_binding(&binding),
            Err(HotkeyError::UnsupportedModifier(_))
        ));
    }

    #[test]
    fn empty_primary_rejected() {
        let binding = ShortcutBinding {
            primary: "".into(),
            modifiers: vec!["cmd".into()],
        };
        assert!(matches!(
            parse_binding(&binding),
            Err(HotkeyError::UnsupportedKey(_))
        ));
    }

    #[test]
    fn bare_shift_is_rejected_for_combo_hotkey() {
        let binding = ShortcutBinding {
            primary: "Shift".into(),
            modifiers: vec![],
        };
        assert!(matches!(
            validate_binding(&binding),
            Err(HotkeyError::UnsupportedKey(_))
        ));
    }

    #[test]
    fn legacy_modifier_only_is_rejected_for_combo_hotkey() {
        let binding = ShortcutBinding {
            primary: "RightOption".into(),
            modifiers: vec![],
        };
        assert!(matches!(
            validate_binding(&binding),
            Err(HotkeyError::UnsupportedKey(_))
        ));
    }

    #[test]
    fn forward_loop_ignores_unrelated_hotkey_ids() {
        let (event_tx, event_rx) = std::sync::mpsc::channel();
        let (out_tx, out_rx) = std::sync::mpsc::channel();

        event_tx
            .send(GlobalHotKeyEvent {
                id: 7,
                state: HotKeyState::Pressed,
            })
            .unwrap();
        event_tx
            .send(GlobalHotKeyEvent {
                id: 8,
                state: HotKeyState::Released,
            })
            .unwrap();
        event_tx
            .send(GlobalHotKeyEvent {
                id: 8,
                state: HotKeyState::Pressed,
            })
            .unwrap();
        drop(event_tx);

        forward_loop(8, event_rx, out_tx);

        assert!(matches!(out_rx.recv().unwrap(), HotkeyEvent::Released));
        assert!(matches!(out_rx.recv().unwrap(), HotkeyEvent::Pressed));
        assert!(out_rx.try_recv().is_err());
    }

    #[test]
    fn parse_default_qa_binding() {
        let binding = ShortcutBinding::default_qa();
        let parsed = parse_binding(&binding).expect("default binding parses");
        assert!(parsed.mods.contains(Modifiers::SHIFT));
        assert_eq!(parsed.key, Code::Semicolon);
    }

    #[test]
    fn parse_letter_binding() {
        let binding = ShortcutBinding {
            primary: "k".into(),
            modifiers: vec!["cmd".into(), "alt".into()],
        };
        let parsed = parse_binding(&binding).expect("letter binding parses");
        assert_eq!(parsed.key, Code::KeyK);
        #[cfg(target_os = "windows")]
        assert!(parsed.mods.contains(Modifiers::CONTROL));
        #[cfg(not(target_os = "windows"))]
        assert!(parsed.mods.contains(Modifiers::SUPER));
        assert!(parsed.mods.contains(Modifiers::ALT));
    }

    #[test]
    fn cmd_modifier_normalizes_per_platform() {
        let binding = ShortcutBinding {
            primary: ";".into(),
            modifiers: vec!["cmd".into(), "shift".into()],
        };
        let parsed = parse_binding(&binding).expect("binding parses");

        #[cfg(target_os = "windows")]
        {
            assert!(parsed.mods.contains(Modifiers::CONTROL));
            assert!(!parsed.mods.contains(Modifiers::SUPER));
        }

        #[cfg(not(target_os = "windows"))]
        {
            assert!(parsed.mods.contains(Modifiers::SUPER));
        }
    }
}
