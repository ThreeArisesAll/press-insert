use super::*;

#[tauri::command]
pub fn get_settings(coord: CoordinatorState<'_>) -> UserPreferences {
    coord.prefs().get()
}

#[tauri::command]
pub fn get_default_style_system_prompts() -> StyleSystemPrompts {
    StyleSystemPrompts::default()
}

pub(crate) trait SettingsWriter {
    fn read_settings(&self) -> UserPreferences;
    fn write_settings(&self, prefs: UserPreferences) -> Result<(), String>;
    fn sync_active_asr_provider(&self, provider: &str) -> Result<(), String>;
    fn refresh_dictation_hotkey(&self);
    fn refresh_qa_hotkey(&self);
    fn refresh_combo_hotkey(&self);
    fn refresh_translation_hotkey(&self);
    fn refresh_switch_style_hotkey(&self);
    fn refresh_open_app_hotkey(&self);
    fn refresh_coding_agent_hotkey(&self);
}

impl SettingsWriter for Coordinator {
    fn read_settings(&self) -> UserPreferences {
        self.prefs().get()
    }

    fn write_settings(&self, prefs: UserPreferences) -> Result<(), String> {
        self.prefs().set(prefs).map_err(|e| e.to_string())
    }

    fn sync_active_asr_provider(&self, provider: &str) -> Result<(), String> {
        self.sync_active_asr_provider_to_vault(provider)
    }

    fn refresh_dictation_hotkey(&self) {
        self.update_hotkey_binding();
    }

    fn refresh_qa_hotkey(&self) {
        self.update_qa_hotkey_binding();
    }

    fn refresh_combo_hotkey(&self) {
        self.update_combo_hotkey_binding();
    }

    fn refresh_translation_hotkey(&self) {
        self.update_translation_hotkey_binding();
    }

    fn refresh_switch_style_hotkey(&self) {
        self.update_switch_style_hotkey_binding();
    }

    fn refresh_open_app_hotkey(&self) {
        self.update_open_app_hotkey_binding();
    }

    fn refresh_coding_agent_hotkey(&self) {
        self.update_coding_agent_hotkey_binding();
    }
}

impl<T: SettingsWriter + ?Sized> SettingsWriter for Arc<T> {
    fn read_settings(&self) -> UserPreferences {
        (**self).read_settings()
    }

    fn write_settings(&self, prefs: UserPreferences) -> Result<(), String> {
        (**self).write_settings(prefs)
    }

    fn sync_active_asr_provider(&self, provider: &str) -> Result<(), String> {
        (**self).sync_active_asr_provider(provider)
    }

    fn refresh_dictation_hotkey(&self) {
        (**self).refresh_dictation_hotkey();
    }

    fn refresh_qa_hotkey(&self) {
        (**self).refresh_qa_hotkey();
    }

    fn refresh_combo_hotkey(&self) {
        (**self).refresh_combo_hotkey();
    }

    fn refresh_translation_hotkey(&self) {
        (**self).refresh_translation_hotkey();
    }

    fn refresh_switch_style_hotkey(&self) {
        (**self).refresh_switch_style_hotkey();
    }

    fn refresh_open_app_hotkey(&self) {
        (**self).refresh_open_app_hotkey();
    }

    fn refresh_coding_agent_hotkey(&self) {
        (**self).refresh_coding_agent_hotkey();
    }
}

pub(crate) fn persist_settings<T: SettingsWriter>(
    coord: &T,
    mut prefs: UserPreferences,
) -> Result<(), String> {
    let mut previous = coord.read_settings();
    sync_dictation_hotkey_legacy_fields(&mut previous);
    sync_dictation_hotkey_legacy_fields(&mut prefs);
    reject_hotkey_collisions(&prefs)?;
    let dictation_shortcut_changed = previous.dictation_hotkey != prefs.dictation_hotkey;
    let dictation_mode_changed = previous.hotkey.mode != prefs.hotkey.mode;
    let qa_changed = previous.qa_hotkey != prefs.qa_hotkey;
    let translation_changed = previous.translation_hotkey != prefs.translation_hotkey;
    let switch_style_changed = previous.switch_style_hotkey != prefs.switch_style_hotkey;
    let open_app_changed = previous.open_app_hotkey != prefs.open_app_hotkey;
    let coding_agent_changed = previous.coding_agent_enabled != prefs.coding_agent_enabled
        || previous.coding_agent_voice_hotkey != prefs.coding_agent_voice_hotkey;
    let active_asr_provider_changed = previous.active_asr_provider != prefs.active_asr_provider;
    let active_asr_provider = prefs.active_asr_provider.clone();
    if active_asr_provider_changed {
        coord.sync_active_asr_provider(&active_asr_provider)?;
    }
    if let Err(error) = coord.write_settings(prefs.clone()) {
        if active_asr_provider_changed {
            if let Err(rollback_error) =
                coord.sync_active_asr_provider(&previous.active_asr_provider)
            {
                coord.write_settings(prefs).map_err(|roll_forward_error| {
                    format!(
                        "{error}; additionally failed to restore active ASR provider: {rollback_error}; additionally failed to preserve active ASR provider consistency: {roll_forward_error}"
                    )
                })?;
            } else {
                return Err(error);
            }
        } else {
            return Err(error);
        }
    }
    if dictation_shortcut_changed || dictation_mode_changed {
        coord.refresh_dictation_hotkey();
    }
    if dictation_shortcut_changed {
        coord.refresh_combo_hotkey();
    }
    if qa_changed {
        coord.refresh_qa_hotkey();
    }
    if translation_changed {
        coord.refresh_translation_hotkey();
    }
    if switch_style_changed {
        coord.refresh_switch_style_hotkey();
    }
    if open_app_changed {
        coord.refresh_open_app_hotkey();
    }
    if coding_agent_changed {
        coord.refresh_coding_agent_hotkey();
    }
    Ok(())
}

#[tauri::command]
pub fn set_settings(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    tray_microphones: State<'_, TrayMicrophoneMenuState>,
    mut prefs: UserPreferences,
) -> Result<(), String> {
    let packs = coord.style_packs().list().map_err(|e| e.to_string())?;
    sync_style_pack_preferences(&mut prefs, &packs);
    // Broadcast to all webviews. issue #205: QaPanel runs in an independent webview
    // without HotkeySettingsContext, so it must rely on events to detect hotkey changes;
    // otherwise when the panel is visible and the user changes the hotkey, the
    // "{recordHotkey}" text in the popup will remain stuck at the old value.
    persist_settings(&*coord, prefs.clone())?;
    // refresh_tray_microphone_menu internally calls NSStatusItem.set_menu and must run on the main thread.
    // set_settings itself is a synchronous Tauri command running on the IPC handler thread; calling it
    // directly from here triggers macOS main thread assertions or deadlocks in the dispatch queue, causing
    // the entire UI to become unresponsive (user presses keys but nothing happens - this is the root cause).
    // Dispatch to main thread returns immediately without blocking the IPC thread.
    let app_for_main = app.clone();
    let prefs_for_main = prefs.clone();
    let _ = app.run_on_main_thread(move || {
        if let Err(err) = crate::refresh_tray_microphone_menu(&app_for_main) {
            log::warn!("[tray] refresh microphone menu after settings save failed: {err}");
            let tray_state = app_for_main.state::<TrayMicrophoneMenuState>();
            sync_tray_microphone_selection(
                &tray_state.lock(),
                &prefs_for_main.microphone_device_name,
            );
        }
    });
    // Suppress unused warning: tray_microphones is now retrieved via app.state in the closure,
    // but the function signature retains the State parameter so Tauri can inject it before calling.
    let _ = tray_microphones;
    let _ = app.emit("prefs:changed", &prefs);
    Ok(())
}
