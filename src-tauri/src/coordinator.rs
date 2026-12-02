use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::Instant;

use anyhow::Context;
use chrono::Utc;
use ferrous_opencc::{config::BuiltinConfig, OpenCC};
use global_hotkey::hotkey::HotKey;
use parking_lot::Mutex;
use tauri::{async_runtime, AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::asr::{DictionaryHotword, RawTranscript};
use crate::asr_provider::AsrSession;
use crate::combo_hotkey::{ComboHotkeyError, ComboHotkeyEvent, ComboHotkeyMonitor};
use crate::coordinator_state::{
    begin_cancel_session_state, begin_recording_abort_before_restore, begin_session_state,
    finish_cancel_session_state, finish_starting_session_state, publish_abort_idle_after_restore,
    start_processing_if_listening, startup_race_status, BeginOutcome, SessionId, SessionPhase,
    SessionState, StartupRaceStatus,
};
use crate::hotkey::{HotkeyEvent, HotkeyMonitor};
use crate::persistence::{
    CorrectionRuleStore, CredentialsVault, DictionaryStore, HistoryStore, PreferencesStore,
    StylePackStore,
};

use crate::llm_provider::{self, ActiveLlmProvider, CapabilityResult, RuntimeRequest};
use crate::recorder::{Recorder, RecorderError};
use crate::selection::capture_selection;
use crate::shortcut_binding::{resolve_binding, ResolvedShortcut};
use crate::types::{
    CapsulePayload, CapsuleState, DictationSession, HotkeyCapability, HotkeyInstallError,
    HotkeyStatus, HotkeyStatusState, InsertStatus, PolishMode,
};
#[cfg(target_os = "windows")]
use crate::windows_ime_ipc::ImeSubmitTarget;
#[cfg(target_os = "windows")]
use crate::windows_ime_session::{PreparedWindowsImeSession, WindowsImeSessionController};

mod capsule;
mod dictation;
mod dictation_end;
mod dictation_session;
mod dictation_streaming;
mod hotkey_supervisors;
mod ime_insertion;
mod llm_pipeline;
mod microphone_permission;
mod qa;
mod qa_session;
mod qa_state;
mod recording_arm;
mod resources;

pub(crate) use capsule::*;
pub(crate) use dictation_end::*;
pub(crate) use dictation_session::*;
pub(crate) use dictation_streaming::*;
pub(crate) use hotkey_supervisors::*;
pub(crate) use ime_insertion::*;
pub(crate) use llm_pipeline::*;
pub(crate) use qa_session::*;

#[cfg(any(debug_assertions, test))]
use dictation::{handle_pressed, handle_released};
use dictation::{handle_pressed_edge, handle_released_edge};
#[cfg(test)]
use dictation_session::dictation_error_code;
use dictation_session::{begin_session, cancel_session, request_stop_during_starting};
use qa::{close_qa_panel, handle_qa_hotkey_pressed};
use qa_state::{QaPhase, QaSessionState};
#[cfg(test)]
use resources::discard_startup_resources_for_session;
use resources::{
    acquire_recording_mute, release_recording_mute, selected_microphone_device_name,
    stop_microphone_preview_with_owner, stop_qa_recorder, SessionResource,
    SharedRecordingMuteState,
};

pub struct Coordinator {
    inner: Arc<Inner>,
}

/// Persistence stores: all JSON-backed and DB-backed data stores.
pub(super) struct PersistedStores {
    pub(super) history: HistoryStore,
    pub(super) prefs: PreferencesStore,
    pub(super) style_packs: StylePackStore,
    pub(super) vocab: DictionaryStore,
    pub(super) correction_rules: CorrectionRuleStore,
}

/// Dictation session runtime: state machine, ASR/recorder resources, audio mute,
/// cooldown, and translation-mode flag.
pub(super) struct SessionRuntime {
    pub(super) state: Mutex<SessionState>,
    pub(super) asr: Mutex<Option<SessionResource<Arc<AsrSession>>>>,
    pub(super) recorder: Mutex<Option<SessionResource<(Recorder, bool)>>>,
    pub(super) audio_archive_active: AtomicBool,
    pub(super) recording_mute: Mutex<SharedRecordingMuteState>,
    pub(super) session_cooldown_until: Mutex<Option<std::time::Instant>>,
    pub(super) translation_modifier_seen: AtomicBool,
}

/// Hotkey monitor runtime: primary hotkey listener, combo/translation hotkey
/// monitors, latch state, debounce timestamp, and shortcut-recording gate.
pub(super) struct HotkeyRuntime {
    pub(super) hotkey: Mutex<Option<HotkeyMonitor>>,
    pub(super) hotkey_status: Mutex<HotkeyStatus>,
    pub(super) hotkey_trigger_held: AtomicBool,
    pub(super) last_hotkey_dispatch_at: Mutex<Option<std::time::Instant>>,
    pub(super) shortcut_recording_active: AtomicBool,
    pub(super) combo_hotkey: Mutex<Option<ComboHotkeyMonitor>>,
    pub(super) translation_hotkey: Mutex<Option<ComboHotkeyMonitor>>,
}

/// QA assistant runtime: QA hotkey, capsule UI state, QA session state, layout
/// cache, and QA-specific ASR/recorder.
pub(super) struct QaRuntime {
    pub(super) qa_hotkey: Mutex<Option<ComboHotkeyMonitor>>,
    pub(super) last_capsule_state: Mutex<Option<CapsuleState>>,
    pub(super) qa_state: Mutex<QaSessionState>,
    pub(super) capsule_layout: Mutex<Option<CapsuleLayoutState>>,
    pub(super) qa_asr: Mutex<Option<SessionResource<Arc<AsrSession>>>>,
    pub(super) qa_recorder: Mutex<Option<SessionResource<(Recorder, bool)>>>,
}

pub(super) struct Inner {
    app: Mutex<Option<AppHandle>>,
    shutdown: AtomicBool,
    stores: PersistedStores,
    session: SessionRuntime,
    hotkeys: HotkeyRuntime,
    qa: QaRuntime,
    /// Serialize native start/install and take/stop/join for voice sessions and
    /// microphone preview. State locks are never held while acquiring it.
    native_recorder_operation: Mutex<()>,
    microphone_preview: Mutex<Option<Recorder>>,
    #[cfg(target_os = "windows")]
    windows_ime: WindowsImeSessionController,
    #[cfg(target_os = "windows")]
    prepared_windows_ime_session: Arc<Mutex<Vec<PreparedWindowsImeSessionSlot>>>,
}

#[cfg(target_os = "windows")]
#[derive(Debug)]
struct PreparedWindowsImeSessionSlot {
    session_id: SessionId,
    prepared: PreparedWindowsImeSession,
}

impl Coordinator {
    #[cfg(test)]
    pub(crate) fn new() -> Self {
        Self::try_new().expect("initialize isolated coordinator for test")
    }

    pub fn try_new() -> anyhow::Result<Self> {
        let history = HistoryStore::new().context("initialize history store")?;
        let prefs = PreferencesStore::new().context("initialize preferences store")?;
        let style_packs = StylePackStore::new(&prefs).context("initialize style pack store")?;
        let vocab = DictionaryStore::new().context("initialize dictionary store")?;
        let correction_rules =
            CorrectionRuleStore::new().context("initialize correction rule store")?;

        Ok(Self {
            inner: Arc::new(Inner {
                app: Mutex::new(None),
                shutdown: AtomicBool::new(false),
                stores: PersistedStores {
                    history,
                    prefs,
                    style_packs,
                    vocab,
                    correction_rules,
                },
                session: SessionRuntime {
                    state: Mutex::new(SessionState::default()),
                    asr: Mutex::new(None),
                    recorder: Mutex::new(None),
                    audio_archive_active: AtomicBool::new(false),
                    recording_mute: Mutex::new(SharedRecordingMuteState::new()),
                    session_cooldown_until: Mutex::new(None),
                    translation_modifier_seen: AtomicBool::new(false),
                },
                hotkeys: HotkeyRuntime {
                    hotkey: Mutex::new(None),
                    hotkey_status: Mutex::new(HotkeyStatus::default()),
                    hotkey_trigger_held: AtomicBool::new(false),
                    last_hotkey_dispatch_at: Mutex::new(None),
                    shortcut_recording_active: AtomicBool::new(false),
                    combo_hotkey: Mutex::new(None),
                    translation_hotkey: Mutex::new(None),
                },
                qa: QaRuntime {
                    qa_hotkey: Mutex::new(None),
                    last_capsule_state: Mutex::new(None),
                    qa_state: Mutex::new(QaSessionState::default()),
                    capsule_layout: Mutex::new(None),
                    qa_asr: Mutex::new(None),
                    qa_recorder: Mutex::new(None),
                },
                native_recorder_operation: Mutex::new(()),
                microphone_preview: Mutex::new(None),
                #[cfg(target_os = "windows")]
                windows_ime: WindowsImeSessionController::new(),
                #[cfg(target_os = "windows")]
                prepared_windows_ime_session: Arc::new(Mutex::new(Vec::new())),
            }),
        })
    }

    pub fn bind_app(&self, handle: AppHandle) {
        *self.inner.app.lock() = Some(handle);
    }

    pub fn start_hotkey_listener(&self) {
        if !crate::voice_input::is_available() {
            log::info!(
                "[coord] skip dictation hotkey listener: {}",
                crate::voice_input::UNAVAILABLE_MESSAGE
            );
            return;
        }
        let inner = Arc::clone(&self.inner);
        std::thread::Builder::new()
            .name("press-insert-hotkey-supervisor".into())
            .spawn(move || hotkey_supervisor_loop(inner))
            .ok();
    }

    pub fn stop_hotkey_listener(&self) {
        self.inner.hotkeys.hotkey.lock().take();
    }

    pub fn start_qa_hotkey_listener(&self) {
        if !crate::voice_input::is_available() {
            log::info!(
                "[coord] skip QA hotkey listener: {}",
                crate::voice_input::UNAVAILABLE_MESSAGE
            );
            return;
        }
        let inner = Arc::clone(&self.inner);
        std::thread::Builder::new()
            .name("press-insert-qa-hotkey-supervisor".into())
            .spawn(move || qa_hotkey_supervisor_loop(inner))
            .ok();
    }

    pub fn stop_qa_hotkey_listener(&self) {
        let app = self.inner.app.lock().clone();
        if let Some(app) = app {
            let inner = Arc::clone(&self.inner);
            let _ = app.run_on_main_thread(move || {
                inner.qa.qa_hotkey.lock().take();
            });
        } else {
            self.inner.qa.qa_hotkey.lock().take();
        }
    }

    pub fn start_combo_hotkey_listener(&self) {
        if !crate::voice_input::is_available() {
            log::info!(
                "[coord] skip dictation combo hotkey listener: {}",
                crate::voice_input::UNAVAILABLE_MESSAGE
            );
            return;
        }
        let inner = Arc::clone(&self.inner);
        std::thread::Builder::new()
            .name("press-insert-combo-hotkey-supervisor".into())
            .spawn(move || combo_hotkey_supervisor_loop(inner))
            .ok();
    }

    pub fn stop_combo_hotkey_listener(&self) {
        take_combo_hotkey_on_main_thread(&self.inner);
    }

    pub fn start_translation_hotkey_listener(&self) {
        if !crate::voice_input::is_available() {
            log::info!(
                "[coord] skip translation hotkey listener: {}",
                crate::voice_input::UNAVAILABLE_MESSAGE
            );
            return;
        }
        let inner = Arc::clone(&self.inner);
        std::thread::Builder::new()
            .name("press-insert-translation-hotkey-supervisor".into())
            .spawn(move || translation_hotkey_supervisor_loop(inner))
            .ok();
    }

    pub fn stop_translation_hotkey_listener(&self) {
        take_translation_hotkey_on_main_thread(&self.inner);
    }

    fn update_dictation_global_hotkey(&self, hotkey: Option<HotKey>) {
        let Some(hotkey) = hotkey else {
            take_combo_hotkey_on_main_thread(&self.inner);
            return;
        };
        let app = self.inner.app.lock().clone();
        let Some(app) = app else {
            log::warn!("[coord] update combo hotkey binding: AppHandle not bound, skipping");
            return;
        };
        let inner_clone = Arc::clone(&self.inner);
        let _ = app.run_on_main_thread(move || {
            if let Some(monitor) = inner_clone.hotkeys.combo_hotkey.lock().as_ref() {
                if let Err(e) = monitor.update_binding(hotkey) {
                    log::warn!("[coord] update combo hotkey binding failed: {e}");
                }
                return;
            }
            let (tx, rx) = mpsc::channel::<ComboHotkeyEvent>();
            match ComboHotkeyMonitor::start(hotkey, tx) {
                Ok(monitor) => {
                    *inner_clone.hotkeys.combo_hotkey.lock() = Some(monitor);
                    log::info!(
                        "[coord] combo hotkey listener installed on main thread (via update)"
                    );
                    let bridge_inner = Arc::clone(&inner_clone);
                    std::thread::Builder::new()
                        .name("press-insert-combo-hotkey-bridge".into())
                        .spawn(move || combo_hotkey_bridge_loop(bridge_inner, rx))
                        .ok();
                }
                Err(e) => {
                    log::warn!("[coord] update combo hotkey binding failed: {e}");
                }
            }
        });
    }

    pub fn update_qa_hotkey_binding(&self) {
        if !crate::voice_input::is_available() {
            return;
        }
        let prefs = self.inner.stores.prefs.get();
        let hotkey = match resolve_binding(&prefs.qa_hotkey) {
            Ok(ResolvedShortcut::Global(hotkey)) => Some(hotkey),
            Ok(ResolvedShortcut::ModifierOnly(_)) => None,
            Ok(ResolvedShortcut::Disabled | ResolvedShortcut::BareShift) => {
                log::warn!("[coord] QA hotkey is not dispatchable");
                None
            }
            Err(error) => {
                log::warn!("[coord] QA hotkey is invalid: {error}");
                None
            }
        };
        self.update_modifier_shortcut_bindings();
        let Some(hotkey) = hotkey else {
            take_combo_monitor_on_main_thread(&self.inner, |inner| &inner.qa.qa_hotkey);
            return;
        };
        let app = self.inner.app.lock().clone();
        let Some(app) = app else {
            log::warn!("[coord] update QA hotkey binding: AppHandle not bound, skipping");
            return;
        };
        let inner_clone = Arc::clone(&self.inner);
        let _ = app.run_on_main_thread(move || {
            if let Some(monitor) = inner_clone.qa.qa_hotkey.lock().as_ref() {
                if let Err(e) = monitor.update_binding(hotkey) {
                    log::warn!("[coord] update QA hotkey binding failed: {e}");
                }
                return;
            }
            let (tx, rx) = mpsc::channel::<ComboHotkeyEvent>();
            match ComboHotkeyMonitor::start(hotkey, tx) {
                Ok(monitor) => {
                    *inner_clone.qa.qa_hotkey.lock() = Some(monitor);
                    log::info!("[coord] QA hotkey listener installed on main thread (via update)");
                    let bridge_inner = Arc::clone(&inner_clone);
                    std::thread::Builder::new()
                        .name("press-insert-qa-hotkey-bridge".into())
                        .spawn(move || qa_hotkey_bridge_loop(bridge_inner, rx))
                        .ok();
                }
                Err(e) => {
                    log::warn!("[coord] update QA hotkey binding failed: {e}");
                }
            }
        });
    }

    pub fn update_translation_hotkey_binding(&self) {
        if let Err(e) = self.try_update_translation_hotkey_binding() {
            log::warn!("[coord] update translation hotkey binding failed: {e}");
        }
    }

    pub fn try_update_translation_hotkey_binding(&self) -> Result<(), String> {
        if !crate::voice_input::is_available() {
            return Ok(());
        }
        let prefs = self.inner.stores.prefs.get();
        let hotkey = match resolve_binding(&prefs.translation_hotkey).map_err(|e| e.to_string())? {
            ResolvedShortcut::Global(hotkey) => Some(hotkey),
            ResolvedShortcut::BareShift | ResolvedShortcut::ModifierOnly(_) => None,
            ResolvedShortcut::Disabled => return Err("Translation hotkey is disabled".into()),
        };
        self.update_modifier_shortcut_bindings();
        let Some(hotkey) = hotkey else {
            take_translation_hotkey_on_main_thread(&self.inner);
            return Ok(());
        };
        let app = self.inner.app.lock().clone();
        let Some(app) = app else {
            return Err("AppHandle not bound, cannot register translation hotkey".into());
        };
        let inner_clone = Arc::clone(&self.inner);
        let (result_tx, result_rx) = mpsc::sync_channel::<Result<(), String>>(1);
        let _ = app.run_on_main_thread(move || {
            let result = update_translation_hotkey_on_main_thread(inner_clone, hotkey);
            let _ = result_tx.send(result.map_err(|e| e.to_string()));
        });
        match result_rx.recv_timeout(std::time::Duration::from_secs(5)) {
            Ok(result) => result,
            Err(_) => Err("Translation hotkey registration timed out".into()),
        }
    }

    pub fn qa_hotkey_label(&self) -> String {
        self.inner.stores.prefs.get().qa_hotkey.display_label()
    }

    pub fn qa_window_dismiss(&self) {
        close_qa_panel(&self.inner);
    }

    pub fn qa_window_pin(&self, pinned: bool) {
        self.inner.qa.qa_state.lock().set_pinned(pinned);
        log::info!("[coord] QA window pinned={pinned}");
    }

    pub fn history(&self) -> &HistoryStore {
        &self.inner.stores.history
    }
    pub fn prefs(&self) -> &PreferencesStore {
        &self.inner.stores.prefs
    }
    pub fn sync_active_providers_from_preferences(&self) -> Result<(), String> {
        let _commit = self.inner.stores.prefs.lock_updates();
        let prefs = self.inner.stores.prefs.get();
        self.sync_active_providers_to_vault(&prefs.active_asr_provider, &prefs.active_llm_provider)
    }
    pub fn sync_active_providers_to_vault(&self, asr: &str, llm: &str) -> Result<(), String> {
        if CredentialsVault::get_active_asr() == asr && CredentialsVault::get_active_llm() == llm {
            return Ok(());
        }
        CredentialsVault::set_active_providers(asr, llm).map_err(|e| e.to_string())
    }
    pub fn style_packs(&self) -> &StylePackStore {
        &self.inner.stores.style_packs
    }
    pub fn vocab(&self) -> &DictionaryStore {
        &self.inner.stores.vocab
    }
    pub fn correction_rules(&self) -> &CorrectionRuleStore {
        &self.inner.stores.correction_rules
    }

    pub fn update_hotkey_binding(&self) {
        if !crate::voice_input::is_available() {
            return;
        }
        let prefs = self.inner.stores.prefs.get();
        let resolved = match resolve_binding(&prefs.dictation_hotkey) {
            Ok(resolved) => resolved,
            Err(error) => {
                log::warn!("[coord] dictation hotkey is invalid: {error}");
                ResolvedShortcut::Disabled
            }
        };
        let dictation_trigger = match resolved {
            ResolvedShortcut::ModifierOnly(trigger) => Some(trigger),
            _ => None,
        };
        let global_hotkey = match resolved {
            ResolvedShortcut::Global(hotkey) => Some(hotkey),
            _ => None,
        };
        self.update_dictation_global_hotkey(global_hotkey);
        self.ensure_modifier_hotkey_monitor(dictation_trigger);
        self.update_modifier_shortcut_bindings();
    }

    fn ensure_modifier_hotkey_monitor(&self, trigger: Option<crate::types::HotkeyTrigger>) {
        if let Some(monitor) = self.inner.hotkeys.hotkey.lock().as_ref() {
            monitor.update_dictation_trigger(trigger);
            return;
        }
        let (tx, rx) = mpsc::channel::<HotkeyEvent>();
        match HotkeyMonitor::start(trigger, tx) {
            Ok(monitor) => {
                let adapter = monitor.kind();
                *self.inner.hotkeys.hotkey.lock() = Some(monitor);
                *self.inner.hotkeys.hotkey_status.lock() = HotkeyStatus {
                    adapter,
                    state: HotkeyStatusState::Installed,
                    message: Some(format!("{} installed", adapter.display_name())),
                    last_error: None,
                };
                let inner_clone = Arc::clone(&self.inner);
                std::thread::Builder::new()
                    .name("press-insert-hotkey-bridge".into())
                    .spawn(move || hotkey_bridge_loop(inner_clone, rx))
                    .ok();
            }
            Err(e) => {
                *self.inner.hotkeys.hotkey_status.lock() = HotkeyStatus {
                    adapter: HotkeyCapability::current().adapter,
                    state: HotkeyStatusState::Failed,
                    message: Some(e.message.clone()),
                    last_error: Some(e),
                };
            }
        }
    }

    pub fn update_modifier_shortcut_bindings(&self) {
        if let Some(monitor) = self.inner.hotkeys.hotkey.lock().as_ref() {
            let (qa_trigger, translation_trigger) = modifier_shortcut_triggers(&self.inner);
            monitor.update_modifier_shortcuts(qa_trigger, translation_trigger);
        }
    }

    pub fn hotkey_status(&self) -> HotkeyStatus {
        self.inner.hotkeys.hotkey_status.lock().clone()
    }

    pub fn hotkey_capability(&self) -> HotkeyCapability {
        HotkeyCapability::current()
    }

    pub async fn start_dictation(&self) -> Result<(), String> {
        begin_session(&self.inner).await
    }

    pub async fn stop_dictation(&self) -> Result<(), String> {
        if self.inner.session.state.lock().phase == SessionPhase::Starting {
            request_stop_during_starting(&self.inner, "manual stop");
            return Ok(());
        }
        end_session(&self.inner).await
    }

    pub fn cancel_dictation(&self) {
        cancel_session(&self.inner);
    }

    pub async fn start_microphone_level_monitor(&self, device_name: String) -> Result<(), String> {
        let inner = Arc::clone(&self.inner);
        tauri::async_runtime::spawn_blocking(move || {
            resources::start_microphone_level_monitor(&inner, device_name)
        })
        .await
        .map_err(|error| format!("start microphone monitor task failed: {error}"))?
    }

    pub async fn stop_microphone_level_monitor(&self) -> Result<(), String> {
        let inner = Arc::clone(&self.inner);
        tauri::async_runtime::spawn_blocking(move || {
            resources::stop_microphone_level_monitor(&inner)
        })
        .await
        .map_err(|error| format!("stop microphone monitor task failed: {error}"))
    }

    pub fn dictation_phase_for_cli(&self) -> SessionPhase {
        self.inner.session.state.lock().phase
    }

    pub async fn cli_toggle_qa_panel(&self) {
        handle_qa_hotkey_pressed(&self.inner).await;
    }

    pub fn set_shortcut_recording_active(&self, active: bool) {
        self.inner
            .hotkeys
            .shortcut_recording_active
            .store(active, Ordering::SeqCst);
        if active {
            reset_shortcut_held_state(&self.inner);
        }
        log::info!("[coord] shortcut recording active={active}");
    }

    #[cfg(any(debug_assertions, test))]
    pub async fn inject_hotkey_click_for_dev(&self) -> Result<(), String> {
        log::info!("[coord] dev hotkey injection started");
        handle_pressed(&self.inner).await;
        handle_released(&self.inner).await;
        cancel_session(&self.inner);
        Ok(())
    }

    pub fn preview_style_pack_runtime(
        &self,
        style_pack: &crate::types::StylePack,
    ) -> crate::types::StylePackRuntimeDiagnostics {
        let prefs = self.inner.stores.prefs.get();
        let hotwords = enabled_phrases(&self.inner);
        let single_turn = crate::polish::assemble_polish_system_prompt(
            &style_pack.prompt,
            &hotwords,
            &prefs.output_language_variants,
            None,
            false,
        );
        let multi_turn = crate::polish::assemble_polish_system_prompt(
            &style_pack.prompt,
            &hotwords,
            &prefs.output_language_variants,
            None,
            true,
        );
        crate::types::StylePackRuntimeDiagnostics {
            pack_id: style_pack.id.clone(),
            pack_name: style_pack.name.clone(),
            pack_prompt: style_pack.prompt.clone(),
            pack_prompt_chars: style_pack.prompt.chars().count(),
            context_premise: single_turn.context_premise.clone(),
            context_premise_chars: single_turn.context_premise.chars().count(),
            hotword_block: single_turn.hotword_block.clone(),
            hotword_block_chars: single_turn.hotword_block.chars().count(),
            history_instruction: multi_turn.history_instruction.clone(),
            history_instruction_chars: multi_turn.history_instruction.chars().count(),
            single_turn_prompt: single_turn.effective_system_prompt.clone(),
            single_turn_prompt_chars: single_turn.effective_system_prompt.chars().count(),
            multi_turn_prompt: multi_turn.effective_system_prompt.clone(),
            multi_turn_prompt_chars: multi_turn.effective_system_prompt.chars().count(),
            hotwords,
            context_window_minutes: prefs.polish_context_window_minutes,
            includes_context_premise: single_turn.includes_context_premise,
            includes_hotword_block: single_turn.includes_hotword_block,
            includes_history_instruction: multi_turn.includes_history_instruction,
            preview_omits_front_app: true,
        }
    }
}

#[cfg(any(debug_assertions, test))]
fn hotkey_injection_dry_run_enabled() -> bool {
    std::env::var_os("PRESSINSERT_HOTKEY_INJECTION_DRY_RUN").is_some()
}

#[cfg(any(debug_assertions, test))]
fn debug_transcript_override_text() -> Option<String> {
    let path = std::env::var_os("PRESSINSERT_DEBUG_TRANSCRIPT_FILE")?;
    let text = std::fs::read_to_string(path).ok()?;
    let trimmed = text.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

#[cfg(test)]
mod tests;

fn startup_race_status_for_starting(
    inner: &Arc<Inner>,
    captured_session_id: SessionId,
) -> StartupRaceStatus {
    let state = inner.session.state.lock();
    startup_race_status(&state, captured_session_id)
}

fn set_phase_idle_if_session_matches(inner: &Arc<Inner>, session_id: SessionId) {
    let mut state = inner.session.state.lock();
    if state.session_id == session_id {
        state.phase = SessionPhase::Idle;
    }
}
