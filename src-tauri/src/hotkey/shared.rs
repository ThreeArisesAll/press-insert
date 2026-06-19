//! Cross-platform shared state and listener-thread bootstrap for the hotkey monitor.
//!
//! Holds the [`Shared`] state exchanged between the listener thread and the platform
//! adapter, the synchronous listener-thread spawn helper [`start_listener_thread`], and
//! the shared-state mutation helpers used by adapters to apply binding / modifier-shortcut
//! updates and to reset held-state latches.
//!
//! These items are only reachable from within the `hotkey` module tree (visibility
//! `pub(super)`); they are not part of the crate-facing API.

use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::RwLock;

use crate::types::{HotkeyBinding, HotkeyInstallError, HotkeyTrigger};

use super::HotkeyEvent;

/// Cross-platform state shared between the listener thread and the platform adapter.
///
/// Holds the current binding, optional QA / translation modifier triggers, and the
/// held-state latches used to deduplicate OS auto-repeat events into single edge events.
pub(super) struct Shared {
    pub(super) binding: RwLock<HotkeyBinding>,
    /// Whether the trigger key is currently in "held" state. OS auto-repeat events are deduplicated using this.
    pub(super) trigger_held: AtomicBool,
    pub(super) qa_trigger: RwLock<Option<HotkeyTrigger>>,
    pub(super) qa_trigger_held: AtomicBool,
    pub(super) translation_trigger: RwLock<Option<HotkeyTrigger>>,
    pub(super) translation_trigger_held: AtomicBool,
    /// Shift (translation modifier key) currently held. Used to identify down edge on FLAGS_CHANGED
    /// (only sends TranslationModifierPressed when false → true). See issue #4.
    pub(super) translation_modifier_held: AtomicBool,
}

pub(super) fn install_error(code: &str, message: impl Into<String>) -> HotkeyInstallError {
    HotkeyInstallError {
        code: code.into(),
        message: message.into(),
    }
}

pub(super) fn send_or_log(tx: &Sender<HotkeyEvent>, evt: HotkeyEvent) {
    if let Err(e) = tx.send(evt) {
        log::warn!("[hotkey] event send failed: {e}");
    }
}

pub(super) type StartupTx<T> = mpsc::Sender<Result<T, HotkeyInstallError>>;

pub(super) struct ListenerThread<T> {
    pub(super) shared: Arc<Shared>,
    pub(super) startup: T,
}

/// Spawn the listener thread and **wait synchronously** for it to confirm
/// the OS-level hook installed so the caller can surface an actual adapter
/// status instead of silently dropping events.
pub(super) fn start_listener_thread<T, F>(
    binding: HotkeyBinding,
    tx: Sender<HotkeyEvent>,
    thread_name: &str,
    startup_timeout_message: &'static str,
    run_listen_loop: F,
) -> Result<ListenerThread<T>, HotkeyInstallError>
where
    T: Send + 'static,
    F: FnOnce(Arc<Shared>, Sender<HotkeyEvent>, StartupTx<T>) + Send + 'static,
{
    let shared = Arc::new(Shared {
        binding: RwLock::new(binding),
        trigger_held: AtomicBool::new(false),
        qa_trigger: RwLock::new(None),
        qa_trigger_held: AtomicBool::new(false),
        translation_trigger: RwLock::new(None),
        translation_trigger_held: AtomicBool::new(false),
        translation_modifier_held: AtomicBool::new(false),
    });

    let thread_shared = Arc::clone(&shared);
    let (status_tx, status_rx) = mpsc::channel::<Result<T, HotkeyInstallError>>();
    std::thread::Builder::new()
        .name(thread_name.into())
        .spawn(move || run_listen_loop(thread_shared, tx, status_tx))
        .map_err(|e| install_error("spawn_failed", format!("hotkey thread start failed: {e}")))?;

    match status_rx.recv_timeout(Duration::from_secs(3)) {
        Ok(Ok(startup)) => Ok(ListenerThread { shared, startup }),
        Ok(Err(err)) => Err(err),
        Err(_) => Err(install_error("startup_timeout", startup_timeout_message)),
    }
}

pub(super) fn update_shared_binding(shared: &Shared, binding: HotkeyBinding) {
    {
        let mut current = shared.binding.write();
        if *current == binding {
            // Binding unchanged (e.g. supervisor reapplies same binding every 5s periodically): don't touch held latch.
            // Otherwise during long press it would clear "already held" to false, so on release `!is_active && was_held`
            // doesn't hold, no Released sent — hold mode (PressInsert Computer Use hold-to-speak) recording won't stop,
            // need to press again.
            // Reproduction: long press >5s crossing one supervisor poll triggers it.
            return;
        }
        *current = binding;
    }
    shared
        .trigger_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
}

pub(super) fn update_shared_modifier_shortcuts(
    shared: &Shared,
    qa_trigger: Option<HotkeyTrigger>,
    translation_trigger: Option<HotkeyTrigger>,
) {
    *shared.qa_trigger.write() = qa_trigger;
    *shared.translation_trigger.write() = translation_trigger;
    shared
        .qa_trigger_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
    shared
        .translation_trigger_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
}

pub(super) fn reset_shared_held_state(shared: &Shared) {
    shared
        .trigger_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
    shared
        .qa_trigger_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
    shared
        .translation_trigger_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
    shared
        .translation_modifier_held
        .store(false, std::sync::atomic::Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::Ordering;

    fn shared_with_held_latches() -> Shared {
        Shared {
            binding: RwLock::new(HotkeyBinding::default()),
            trigger_held: AtomicBool::new(true),
            qa_trigger: RwLock::new(None),
            qa_trigger_held: AtomicBool::new(true),
            translation_trigger: RwLock::new(None),
            translation_trigger_held: AtomicBool::new(true),
            translation_modifier_held: AtomicBool::new(true),
        }
    }

    #[test]
    fn reset_shared_held_state_clears_all_shortcut_latches() {
        let shared = shared_with_held_latches();
        reset_shared_held_state(&shared);

        assert!(!shared.trigger_held.load(Ordering::SeqCst));
        assert!(!shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(!shared.translation_trigger_held.load(Ordering::SeqCst));
        assert!(!shared.translation_modifier_held.load(Ordering::SeqCst));
    }

    #[test]
    fn update_binding_resets_only_dictation_latch() {
        let shared = shared_with_held_latches();
        let next = HotkeyBinding {
            trigger: HotkeyTrigger::LeftControl,
            mode: crate::types::HotkeyMode::Hold,
            keys: None,
        };

        update_shared_binding(&shared, next.clone());

        assert_eq!(*shared.binding.read(), next);
        assert!(!shared.trigger_held.load(Ordering::SeqCst));
        assert!(shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_modifier_held.load(Ordering::SeqCst));
    }

    #[test]
    fn update_modifier_shortcuts_resets_only_modifier_latches() {
        let shared = shared_with_held_latches();

        update_shared_modifier_shortcuts(
            &shared,
            Some(HotkeyTrigger::RightCommand),
            Some(HotkeyTrigger::LeftOption),
        );

        assert_eq!(*shared.qa_trigger.read(), Some(HotkeyTrigger::RightCommand));
        assert_eq!(
            *shared.translation_trigger.read(),
            Some(HotkeyTrigger::LeftOption)
        );
        assert!(shared.trigger_held.load(Ordering::SeqCst));
        assert!(!shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(!shared.translation_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_modifier_held.load(Ordering::SeqCst));
    }

    /// Boundary: re-applying the same binding must early-return without touching
    /// the dictation held latch. This protects long-press sessions crossing a
    /// supervisor poll cycle (see comment in `update_shared_binding`).
    #[test]
    fn update_shared_binding_ignores_unchanged_binding_keeps_held_latch() {
        let shared = shared_with_held_latches();
        let current = shared.binding.read().clone();

        update_shared_binding(&shared, current);

        assert!(shared.trigger_held.load(Ordering::SeqCst));
        assert!(shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_modifier_held.load(Ordering::SeqCst));
    }

    /// Boundary: passing `None` for both modifier shortcuts must clear any
    /// previously-configured triggers (not just overwrite held latches).
    #[test]
    fn update_shared_modifier_shortcuts_clears_existing_triggers() {
        let shared = shared_with_held_latches();
        *shared.qa_trigger.write() = Some(HotkeyTrigger::RightCommand);
        *shared.translation_trigger.write() = Some(HotkeyTrigger::LeftOption);

        update_shared_modifier_shortcuts(&shared, None, None);

        assert!(shared.qa_trigger.read().is_none());
        assert!(shared.translation_trigger.read().is_none());
        assert!(!shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(!shared.translation_trigger_held.load(Ordering::SeqCst));
    }

    /// Boundary: `reset_shared_held_state` must be idempotent — calling it on
    /// already-cleared state must not panic or flip any latch back to true.
    #[test]
    fn reset_shared_held_state_is_idempotent() {
        let shared = shared_with_held_latches();

        reset_shared_held_state(&shared);
        reset_shared_held_state(&shared);

        assert!(!shared.trigger_held.load(Ordering::SeqCst));
        assert!(!shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(!shared.translation_trigger_held.load(Ordering::SeqCst));
        assert!(!shared.translation_modifier_held.load(Ordering::SeqCst));
    }
}
