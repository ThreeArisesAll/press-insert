//! Dictation / QA / combo / translation / window hotkey supervisor / bridge / event
//! handling loop.
//!
//! Mechanically extracted from `coordinator.rs` (behavior preserved, only visibility promoted).
//! All free functions/types still access the parent module's `Inner` / session resources / sibling
//! helpers through `use super::*`.

use super::*;

pub(crate) fn hotkey_supervisor_loop(inner: Arc<Inner>) {
    let mut attempts: u32 = 0;
    let mut waiting_for_accessibility_logged = false;
    let capability = HotkeyCapability::current();
    loop {
        if inner.shutdown.load(Ordering::SeqCst) {
            return;
        }
        let prefs = inner.stores.prefs.get();

        if inner.hotkeys.hotkey.lock().is_some() {
            return;
        }

        if crate::permissions::hotkey_install_waiting_for_accessibility() {
            if !waiting_for_accessibility_logged {
                log::info!("[coord] hotkey listener waiting for Accessibility permission");
                waiting_for_accessibility_logged = true;
            }
            *inner.hotkeys.hotkey_status.lock() = HotkeyStatus {
                adapter: capability.adapter,
                state: HotkeyStatusState::Failed,
                message: Some("Accessibility permission not granted".into()),
                last_error: Some(HotkeyInstallError {
                    code: "accessibility_denied".into(),
                    message: "hotkey hook blocked until Accessibility permission is granted".into(),
                }),
            };
            std::thread::sleep(std::time::Duration::from_secs(3));
            continue;
        }
        waiting_for_accessibility_logged = false;

        *inner.hotkeys.hotkey_status.lock() = HotkeyStatus {
            adapter: capability.adapter,
            state: HotkeyStatusState::Starting,
            message: Some(format!(
                "Installing global hotkey listener (attempt {})",
                attempts + 1
            )),
            last_error: None,
        };
        let trigger = match resolve_binding(&prefs.dictation_hotkey) {
            Ok(ResolvedShortcut::ModifierOnly(trigger)) => Some(trigger),
            Ok(_) => None,
            Err(error) => {
                log::warn!("[coord] dictation hotkey is invalid: {error}");
                None
            }
        };
        let (tx, rx) = mpsc::channel::<HotkeyEvent>();
        match HotkeyMonitor::start(trigger, tx) {
            Ok(monitor) => {
                let adapter = monitor.kind();
                let (qa_trigger, translation_trigger) = modifier_shortcut_triggers(&inner);
                monitor.update_modifier_shortcuts(qa_trigger, translation_trigger);
                *inner.hotkeys.hotkey.lock() = Some(monitor);
                *inner.hotkeys.hotkey_status.lock() = HotkeyStatus {
                    adapter,
                    state: HotkeyStatusState::Installed,
                    message: Some(format!("{} installed", adapter.display_name())),
                    last_error: None,
                };
                log::info!(
                    "[coord] hotkey listener installed (after {} attempt(s))",
                    attempts + 1
                );
                let inner_clone = Arc::clone(&inner);
                std::thread::Builder::new()
                    .name("press-insert-hotkey-bridge".into())
                    .spawn(move || hotkey_bridge_loop(inner_clone, rx))
                    .ok();
                return;
            }
            Err(e) => {
                attempts += 1;
                let error_message = e.message.clone();
                *inner.hotkeys.hotkey_status.lock() = HotkeyStatus {
                    adapter: capability.adapter,
                    state: HotkeyStatusState::Failed,
                    message: Some(error_message.clone()),
                    last_error: Some(e),
                };
                if attempts <= 3 || attempts.is_multiple_of(10) {
                    log::warn!(
                        "[coord] hotkey listener attempt #{attempts} failed: {}; retrying in 3s",
                        error_message
                    );
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
            }
        }
    }
}

// ──────────────────────── combo monitor start helper ────────────────────────

/// Outcome of [`try_start_combo_on_main_thread`].
enum ComboStartOutcome {
    Installed {
        monitor: ComboHotkeyMonitor,
        rx: mpsc::Receiver<ComboHotkeyEvent>,
    },
    NoApp,
    Timeout,
    Error(ComboHotkeyError),
}

/// Creates channels, marshals `ComboHotkeyMonitor::start` to the main thread via
/// `run_on_main_thread`, and waits (5s timeout) for the result.
///
/// global-hotkey uses Carbon `RegisterEventHotKey` on macOS, which requires the manager to be
/// constructed on the main thread (issue #118). Shared by all three combo hotkey supervisor loops.
fn try_start_combo_on_main_thread(inner: &Arc<Inner>, hotkey: HotKey) -> ComboStartOutcome {
    let app = match inner.app.lock().clone() {
        Some(a) => a,
        None => return ComboStartOutcome::NoApp,
    };
    let (tx, rx) = mpsc::channel::<ComboHotkeyEvent>();
    let (init_tx, init_rx) = mpsc::sync_channel::<Result<ComboHotkeyMonitor, ComboHotkeyError>>(1);
    let _ = app.run_on_main_thread(move || {
        let _ = init_tx.send(ComboHotkeyMonitor::start(hotkey, tx));
    });
    match init_rx.recv_timeout(std::time::Duration::from_secs(5)) {
        Ok(Ok(monitor)) => ComboStartOutcome::Installed { monitor, rx },
        Ok(Err(e)) => ComboStartOutcome::Error(e),
        Err(_) => ComboStartOutcome::Timeout,
    }
}

// ─────────────────────────── QA hotkey supervisor ───────────────────────────

pub(crate) fn qa_hotkey_supervisor_loop(inner: Arc<Inner>) {
    let mut attempts: u32 = 0;
    loop {
        if inner.shutdown.load(Ordering::SeqCst) {
            return;
        }
        let binding = inner.stores.prefs.get().qa_hotkey;
        let hotkey = match resolve_binding(&binding) {
            Ok(ResolvedShortcut::Global(hotkey)) => hotkey,
            Ok(ResolvedShortcut::ModifierOnly(_)) => {
                take_combo_monitor_on_main_thread(&inner, |inner| &inner.qa.qa_hotkey);
                if let Some(monitor) = inner.hotkeys.hotkey.lock().as_ref() {
                    let (qa_trigger, translation_trigger) = modifier_shortcut_triggers(&inner);
                    monitor.update_modifier_shortcuts(qa_trigger, translation_trigger);
                }
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
            Ok(ResolvedShortcut::Disabled | ResolvedShortcut::BareShift) => {
                take_combo_monitor_on_main_thread(&inner, |inner| &inner.qa.qa_hotkey);
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
            Err(error) => {
                log::warn!("[coord] QA hotkey is invalid: {error}");
                take_combo_monitor_on_main_thread(&inner, |inner| &inner.qa.qa_hotkey);
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
        };

        if inner.qa.qa_hotkey.lock().is_some() {
            // Already registered successfully — skip re-install; sleep 5s to re-check
            // (binding changes are triggered manually through the update path).
            std::thread::sleep(std::time::Duration::from_secs(5));
            continue;
        }

        match try_start_combo_on_main_thread(&inner, hotkey) {
            ComboStartOutcome::NoApp => {
                std::thread::sleep(std::time::Duration::from_secs(1));
                continue;
            }
            ComboStartOutcome::Timeout => {
                attempts += 1;
                if attempts <= 3 || attempts.is_multiple_of(10) {
                    log::warn!(
                        "[coord] QA hotkey registration attempt #{attempts} timed out (main thread no response); retrying in 3s"
                    );
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }
            ComboStartOutcome::Error(e) => {
                attempts += 1;
                if attempts <= 3 || attempts.is_multiple_of(10) {
                    log::warn!("[coord] QA hotkey registration attempt #{attempts} failed: {e}; retrying in 3s");
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }
            ComboStartOutcome::Installed { monitor, rx } => {
                *inner.qa.qa_hotkey.lock() = Some(monitor);
                log::info!(
                    "[coord] QA hotkey listener installed on main thread (after {} attempt(s))",
                    attempts + 1
                );
                let inner_clone = Arc::clone(&inner);
                std::thread::Builder::new()
                    .name("press-insert-qa-hotkey-bridge".into())
                    .spawn(move || qa_hotkey_bridge_loop(inner_clone, rx))
                    .ok();
                attempts = 0;
            }
        }
    }
}

pub(crate) fn qa_hotkey_bridge_loop(inner: Arc<Inner>, rx: mpsc::Receiver<ComboHotkeyEvent>) {
    while let Ok(evt) = rx.recv() {
        if inner
            .hotkeys
            .shortcut_recording_active
            .load(Ordering::SeqCst)
        {
            continue;
        }
        let inner_cloned = Arc::clone(&inner);
        match evt {
            ComboHotkeyEvent::Pressed => {
                async_runtime::spawn(async move { handle_qa_hotkey_pressed(&inner_cloned).await });
            }
            ComboHotkeyEvent::Released => { /* QA hotkey ignores release edges */ }
        }
    }
}

// ─────────────────────────── combo hotkey supervisor ───────────────────────────
pub(crate) fn combo_hotkey_supervisor_loop(inner: Arc<Inner>) {
    let mut attempts: u32 = 0;
    loop {
        if inner.shutdown.load(Ordering::SeqCst) {
            return;
        }
        let binding = inner.stores.prefs.get().dictation_hotkey;
        let hotkey = match resolve_binding(&binding) {
            Ok(ResolvedShortcut::Global(hotkey)) => hotkey,
            Ok(_) => {
                take_combo_hotkey_on_main_thread(&inner);
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
            Err(error) => {
                log::warn!("[coord] dictation hotkey is invalid: {error}");
                take_combo_hotkey_on_main_thread(&inner);
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
        };

        if inner.hotkeys.combo_hotkey.lock().is_some() {
            std::thread::sleep(std::time::Duration::from_secs(5));
            continue;
        }

        match try_start_combo_on_main_thread(&inner, hotkey) {
            ComboStartOutcome::NoApp => {
                std::thread::sleep(std::time::Duration::from_secs(1));
                continue;
            }
            ComboStartOutcome::Timeout => {
                attempts += 1;
                if attempts <= 3 || attempts.is_multiple_of(10) {
                    log::warn!(
                        "[coord] combo hotkey registration attempt #{attempts} timed out (main thread no response); retrying in 3s"
                    );
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }
            ComboStartOutcome::Error(e) => {
                attempts += 1;
                if attempts <= 3 || attempts.is_multiple_of(10) {
                    log::warn!("[coord] combo hotkey registration attempt #{attempts} failed: {e}; retrying in 3s");
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }
            ComboStartOutcome::Installed { monitor, rx } => {
                *inner.hotkeys.combo_hotkey.lock() = Some(monitor);
                log::info!(
                    "[coord] combo hotkey listener installed on main thread (after {} attempt(s))",
                    attempts + 1
                );
                let inner_clone = Arc::clone(&inner);
                std::thread::Builder::new()
                    .name("press-insert-combo-hotkey-bridge".into())
                    .spawn(move || combo_hotkey_bridge_loop(inner_clone, rx))
                    .ok();
                attempts = 0;
            }
        }
    }
}

pub(crate) fn combo_hotkey_bridge_loop(inner: Arc<Inner>, rx: mpsc::Receiver<ComboHotkeyEvent>) {
    while let Ok(evt) = rx.recv() {
        if inner
            .hotkeys
            .shortcut_recording_active
            .load(Ordering::SeqCst)
        {
            continue;
        }
        let inner_cloned = Arc::clone(&inner);
        match evt {
            // P0 #468/#475: Same as hotkey_bridge_loop — Pressed/Released must be awaited serially,
            // otherwise latch race causes combo hotkey double-press to fail.
            ComboHotkeyEvent::Pressed => {
                async_runtime::block_on(async {
                    handle_pressed_edge(&inner_cloned).await;
                });
            }
            ComboHotkeyEvent::Released => {
                async_runtime::block_on(async {
                    handle_released_edge(&inner_cloned).await;
                });
            }
        }
    }
}

pub(crate) fn translation_hotkey_supervisor_loop(inner: Arc<Inner>) {
    let mut attempts: u32 = 0;
    loop {
        if inner.shutdown.load(Ordering::SeqCst) {
            return;
        }
        let binding = inner.stores.prefs.get().translation_hotkey;
        let hotkey = match resolve_binding(&binding) {
            Ok(ResolvedShortcut::Global(hotkey)) => hotkey,
            Ok(ResolvedShortcut::BareShift | ResolvedShortcut::ModifierOnly(_)) => {
                take_translation_hotkey_on_main_thread(&inner);
                if let Some(monitor) = inner.hotkeys.hotkey.lock().as_ref() {
                    let (qa_trigger, translation_trigger) = modifier_shortcut_triggers(&inner);
                    monitor.update_modifier_shortcuts(qa_trigger, translation_trigger);
                }
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
            Ok(ResolvedShortcut::Disabled) => {
                take_translation_hotkey_on_main_thread(&inner);
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
            Err(error) => {
                log::warn!("[coord] translation hotkey is invalid: {error}");
                take_translation_hotkey_on_main_thread(&inner);
                std::thread::sleep(std::time::Duration::from_secs(5));
                continue;
            }
        };

        if inner.hotkeys.translation_hotkey.lock().is_some() {
            std::thread::sleep(std::time::Duration::from_secs(5));
            continue;
        }

        match try_start_combo_on_main_thread(&inner, hotkey) {
            ComboStartOutcome::NoApp => {
                std::thread::sleep(std::time::Duration::from_secs(1));
                continue;
            }
            ComboStartOutcome::Timeout => {
                attempts += 1;
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }
            ComboStartOutcome::Error(e) => {
                attempts += 1;
                if attempts <= 3 || attempts.is_multiple_of(10) {
                    log::warn!(
                        "[coord] translation hotkey registration attempt #{attempts} failed: {e}; retrying in 3s"
                    );
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            }
            ComboStartOutcome::Installed { monitor, rx } => {
                *inner.hotkeys.translation_hotkey.lock() = Some(monitor);
                let inner_clone = Arc::clone(&inner);
                std::thread::Builder::new()
                    .name("press-insert-translation-hotkey-bridge".into())
                    .spawn(move || translation_hotkey_bridge_loop(inner_clone, rx))
                    .ok();
                attempts = 0;
            }
        }
    }
}

pub(crate) fn update_translation_hotkey_on_main_thread(
    inner: Arc<Inner>,
    hotkey: HotKey,
) -> Result<(), ComboHotkeyError> {
    if let Some(monitor) = inner.hotkeys.translation_hotkey.lock().as_ref() {
        return monitor.update_binding(hotkey);
    }
    let (tx, rx) = mpsc::channel::<ComboHotkeyEvent>();
    let monitor = ComboHotkeyMonitor::start(hotkey, tx)?;
    *inner.hotkeys.translation_hotkey.lock() = Some(monitor);
    let bridge_inner = Arc::clone(&inner);
    std::thread::Builder::new()
        .name("press-insert-translation-hotkey-bridge".into())
        .spawn(move || translation_hotkey_bridge_loop(bridge_inner, rx))
        .map_err(|e| ComboHotkeyError::RegisterFailed(format!("spawn bridge thread: {e}")))?;
    Ok(())
}

pub(crate) fn translation_hotkey_bridge_loop(
    inner: Arc<Inner>,
    rx: mpsc::Receiver<ComboHotkeyEvent>,
) {
    while let Ok(evt) = rx.recv() {
        if inner
            .hotkeys
            .shortcut_recording_active
            .load(Ordering::SeqCst)
        {
            continue;
        }
        if matches!(evt, ComboHotkeyEvent::Pressed) {
            mark_translation_modifier_seen(&inner);
        }
    }
}

/// Takes a combo monitor slot on the main thread via `.take()`.
///
/// For combo hotkeys, the "take app → run_on_main_thread if present, otherwise take directly"
/// marshaling semantics are identical; only the field being taken differs (issue #118: listeners
/// must be released on the main thread). The `slot` closure retrieves the corresponding field by
/// `&Arc<Inner>`, eliminating duplication across call sites.
pub(crate) fn take_combo_monitor_on_main_thread(
    inner: &Arc<Inner>,
    slot: impl Fn(&Arc<Inner>) -> &Mutex<Option<ComboHotkeyMonitor>> + Send + 'static,
) {
    let app = inner.app.lock().clone();
    if let Some(app) = app {
        let inner = Arc::clone(inner);
        let _ = app.run_on_main_thread(move || {
            slot(&inner).lock().take();
        });
    } else {
        slot(inner).lock().take();
    }
}

pub(crate) fn take_combo_hotkey_on_main_thread(inner: &Arc<Inner>) {
    take_combo_monitor_on_main_thread(inner, |inner| &inner.hotkeys.combo_hotkey);
}

pub(crate) fn take_translation_hotkey_on_main_thread(inner: &Arc<Inner>) {
    take_combo_monitor_on_main_thread(inner, |inner| &inner.hotkeys.translation_hotkey);
}

pub(crate) fn modifier_shortcut_triggers(
    inner: &Arc<Inner>,
) -> (
    Option<crate::types::HotkeyTrigger>,
    Option<crate::types::HotkeyTrigger>,
) {
    let prefs = inner.stores.prefs.get();
    let modifier_trigger = |binding| match resolve_binding(binding) {
        Ok(ResolvedShortcut::ModifierOnly(trigger)) => Some(trigger),
        _ => None,
    };
    let qa_trigger = modifier_trigger(&prefs.qa_hotkey);
    let translation_trigger = modifier_trigger(&prefs.translation_hotkey);
    (qa_trigger, translation_trigger)
}

pub(crate) fn mark_translation_modifier_seen(inner: &Arc<Inner>) {
    let phase = inner.session.state.lock().phase;
    if matches!(phase, SessionPhase::Starting | SessionPhase::Listening) {
        inner
            .session
            .translation_modifier_seen
            .store(true, Ordering::SeqCst);
        log::info!("[coord] translation modifier seen during {phase:?}");
    }
}

pub(crate) fn hotkey_bridge_loop(inner: Arc<Inner>, rx: mpsc::Receiver<HotkeyEvent>) {
    while let Ok(evt) = rx.recv() {
        if inner
            .hotkeys
            .shortcut_recording_active
            .load(Ordering::SeqCst)
        {
            continue;
        }
        let inner_cloned = Arc::clone(&inner);
        match evt {
            // P0 #468/#475: Pressed/Released must be processed serially; otherwise on Windows
            // WH_KEYBOARD_LL edge intervals are microseconds → two independent spawned tasks are
            // executed in parallel by the work-stealing scheduler → `hotkey_trigger_held` latch
            // flip order is scrambled → next key press is silently swallowed (UI won't close /
            // recording won't stop). Changed to block_on sequential await inside the bridge thread;
            // recv FIFO order is the handler execution order.
            // Note: handle_pressed_edge / handle_released_edge internally go through .await
            // (including network handshake), temporarily blocking this bridge thread; for Hold mode
            // short-press, Released queues in the channel until begin_session completes, but
            // SessionPhase::Starting already has request_stop_during_starting as fallback.
            // When begin_session completes and enters Listening, bridge immediately recv Released
            // → end_session; behavior is correct with only a brief stop delay.
            HotkeyEvent::Pressed => {
                async_runtime::block_on(async {
                    handle_pressed_edge(&inner_cloned).await;
                });
            }
            HotkeyEvent::Released => {
                async_runtime::block_on(async {
                    handle_released_edge(&inner_cloned).await;
                });
            }
            HotkeyEvent::Cancelled => {
                cancel_session(&inner_cloned);
            }
            HotkeyEvent::TranslationModifierPressed => {
                let translation_hotkey = inner_cloned.stores.prefs.get().translation_hotkey;
                if matches!(
                    resolve_binding(&translation_hotkey),
                    Ok(ResolvedShortcut::BareShift | ResolvedShortcut::ModifierOnly(_))
                ) {
                    mark_translation_modifier_seen(&inner_cloned);
                }
            }
            HotkeyEvent::QaShortcutPressed => {
                async_runtime::spawn(async move { handle_qa_hotkey_pressed(&inner_cloned).await });
            }
        }
    }
}

pub(crate) fn reset_shortcut_held_state(inner: &Arc<Inner>) {
    inner
        .hotkeys
        .hotkey_trigger_held
        .store(false, Ordering::SeqCst);
    if let Some(monitor) = inner.hotkeys.hotkey.lock().as_ref() {
        monitor.reset_held_state();
    }
    let prefs = inner.stores.prefs.get();
    if let Ok(ResolvedShortcut::Global(hotkey)) = resolve_binding(&prefs.qa_hotkey) {
        if let Some(monitor) = inner.qa.qa_hotkey.lock().as_ref() {
            if let Err(e) = monitor.update_binding(hotkey) {
                log::warn!("[coord] reset QA hotkey latch failed: {e}");
            }
        }
    }
    if let Ok(ResolvedShortcut::Global(hotkey)) = resolve_binding(&prefs.translation_hotkey) {
        if let Some(monitor) = inner.hotkeys.translation_hotkey.lock().as_ref() {
            if let Err(e) = monitor.update_binding(hotkey) {
                log::warn!("[coord] reset translation hotkey latch failed: {e}");
            }
        }
    }
}
