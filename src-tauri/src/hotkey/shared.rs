use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::RwLock;

use crate::types::{HotkeyInstallError, HotkeyTrigger};

use super::HotkeyEvent;

#[derive(Default)]
pub(super) struct Shared {
    pub(super) dictation_trigger: RwLock<Option<HotkeyTrigger>>,
    pub(super) trigger_held: AtomicBool,
    pub(super) qa_trigger: RwLock<Option<HotkeyTrigger>>,
    pub(super) qa_trigger_held: AtomicBool,
    pub(super) translation_trigger: RwLock<Option<HotkeyTrigger>>,
    pub(super) translation_trigger_held: AtomicBool,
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

pub(super) fn start_listener_thread<T, F>(
    dictation_trigger: Option<HotkeyTrigger>,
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
        dictation_trigger: RwLock::new(dictation_trigger),
        ..Shared::default()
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

pub(super) fn update_shared_dictation_trigger(shared: &Shared, trigger: Option<HotkeyTrigger>) {
    {
        let mut current = shared.dictation_trigger.write();
        if *current == trigger {
            return;
        }
        *current = trigger;
    }
    shared.trigger_held.store(false, Ordering::SeqCst);
}

pub(super) fn update_shared_modifier_shortcuts(
    shared: &Shared,
    qa_trigger: Option<HotkeyTrigger>,
    translation_trigger: Option<HotkeyTrigger>,
) {
    *shared.qa_trigger.write() = qa_trigger;
    *shared.translation_trigger.write() = translation_trigger;
    shared.qa_trigger_held.store(false, Ordering::SeqCst);
    shared
        .translation_trigger_held
        .store(false, Ordering::SeqCst);
}

pub(super) fn reset_shared_held_state(shared: &Shared) {
    shared.trigger_held.store(false, Ordering::SeqCst);
    shared.qa_trigger_held.store(false, Ordering::SeqCst);
    shared
        .translation_trigger_held
        .store(false, Ordering::SeqCst);
    shared
        .translation_modifier_held
        .store(false, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shared_with_held_latches() -> Shared {
        Shared {
            trigger_held: AtomicBool::new(true),
            qa_trigger_held: AtomicBool::new(true),
            translation_trigger_held: AtomicBool::new(true),
            translation_modifier_held: AtomicBool::new(true),
            ..Shared::default()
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
        let next = Some(HotkeyTrigger::LeftControl);

        update_shared_dictation_trigger(&shared, next);

        assert_eq!(*shared.dictation_trigger.read(), next);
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

    #[test]
    fn update_shared_binding_ignores_unchanged_binding_keeps_held_latch() {
        let shared = shared_with_held_latches();
        let current = *shared.dictation_trigger.read();

        update_shared_dictation_trigger(&shared, current);

        assert!(shared.trigger_held.load(Ordering::SeqCst));
        assert!(shared.qa_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_trigger_held.load(Ordering::SeqCst));
        assert!(shared.translation_modifier_held.load(Ordering::SeqCst));
    }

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
