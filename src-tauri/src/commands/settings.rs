use super::*;
use crate::types::{PreferencesPatch, PreferencesSnapshot};
use parking_lot::MutexGuard;

#[tauri::command]
pub async fn get_settings(
    coord: CoordinatorState<'_>,
) -> Result<PreferencesSnapshot, PressInsertError> {
    let coord = coord.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _commit = coord.prefs().lock_updates();
        coord.prefs().snapshot()
    })
    .await
    .map_err(|error| PressInsertError::Internal(error.to_string()))
}

#[tauri::command]
pub fn get_default_style_system_prompts() -> Result<StyleSystemPrompts, PressInsertError> {
    crate::voice_input::ensure_available()?;
    Ok(StyleSystemPrompts::default())
}

pub(crate) trait SettingsWriter {
    fn lock_settings(&self) -> MutexGuard<'_, ()>;
    fn read_snapshot(&self) -> PreferencesSnapshot;
    fn read_settings(&self) -> UserPreferences {
        self.read_snapshot().prefs
    }
    fn normalize_settings(&self, prefs: &mut UserPreferences) -> Result<(), String>;
    fn write_settings(&self, prefs: UserPreferences) -> Result<(), String>;
    fn sync_active_providers(&self, asr: &str, llm: &str) -> Result<(), String>;
    fn refresh_dictation_hotkey(&self);
    fn refresh_qa_hotkey(&self);
    fn refresh_translation_hotkey(&self) -> Result<(), String>;
    fn publish_settings(&self, prefs: &UserPreferences);
}

struct DesktopSettings<'a> {
    coord: &'a Coordinator,
    app: &'a AppHandle,
}

impl SettingsWriter for DesktopSettings<'_> {
    fn lock_settings(&self) -> MutexGuard<'_, ()> {
        self.coord.prefs().lock_updates()
    }
    fn read_snapshot(&self) -> PreferencesSnapshot {
        self.coord.prefs().snapshot()
    }
    fn normalize_settings(&self, prefs: &mut UserPreferences) -> Result<(), String> {
        let packs = self.coord.style_packs().list().map_err(|e| e.to_string())?;
        sync_style_pack_preferences(prefs, &packs);
        Ok(())
    }
    fn write_settings(&self, prefs: UserPreferences) -> Result<(), String> {
        self.coord.prefs().write(prefs).map_err(|e| e.to_string())
    }
    fn sync_active_providers(&self, asr: &str, llm: &str) -> Result<(), String> {
        self.coord.sync_active_providers_to_vault(asr, llm)
    }
    fn refresh_dictation_hotkey(&self) {
        self.coord.update_hotkey_binding();
    }
    fn refresh_qa_hotkey(&self) {
        self.coord.update_qa_hotkey_binding();
    }
    fn refresh_translation_hotkey(&self) -> Result<(), String> {
        self.coord.try_update_translation_hotkey_binding()
    }
    fn publish_settings(&self, _prefs: &UserPreferences) {
        let _ = self.app.emit(crate::events::PREFS_CHANGED, ());
        // Never wait for AppKit while holding the commit lock. The callback
        // reads current state, so a newer commit cannot be reverted by this task.
        let app = self.app.clone();
        let coord = self.app.state::<Arc<Coordinator>>().inner().clone();
        let _ = self.app.run_on_main_thread(move || {
            if let Err(error) = crate::tray::refresh_tray_microphone_menu(&app) {
                log::warn!("[tray] refresh after preferences commit failed: {error}");
                let prefs = coord.prefs().get();
                let tray_state = app.state::<TrayMicrophoneMenuState>();
                sync_tray_microphone_selection(&tray_state.lock(), &prefs.microphone_device_name);
            }
        });
    }
}

/// JSON and the credential vault are separate stores. Keep the existing
/// explicit compensation: restore the old selection, or preserve the new one
/// in JSON if restoring the vault failed.
fn write_with_provider_sync<T: SettingsWriter>(
    writer: &T,
    previous: &UserPreferences,
    prefs: &UserPreferences,
) -> Result<(), String> {
    let provider_changed = previous.active_asr_provider != prefs.active_asr_provider
        || previous.active_llm_provider != prefs.active_llm_provider;
    if provider_changed {
        writer.sync_active_providers(&prefs.active_asr_provider, &prefs.active_llm_provider)?;
    }
    if let Err(error) = writer.write_settings(prefs.clone()) {
        if !provider_changed {
            return Err(error);
        }
        if let Err(rollback_error) = writer
            .sync_active_providers(&previous.active_asr_provider, &previous.active_llm_provider)
        {
            writer.write_settings(prefs.clone()).map_err(|roll_forward_error| format!(
                "{error}; additionally failed to restore active providers: {rollback_error}; additionally failed to preserve active provider consistency: {roll_forward_error}"
            ))?;
        } else {
            return Err(error);
        }
    }
    Ok(())
}

/// The same commit owns all production writers, including style mutations.
/// The operation lock spans latest read, edit, validation, persistence,
/// runtime application and notification; state reads remain independently safe.
pub(crate) fn edit_settings<T: SettingsWriter, R>(
    writer: &T,
    edit: impl FnOnce(&mut UserPreferences) -> Result<R, String>,
) -> Result<(PreferencesSnapshot, R), String> {
    let _commit = writer.lock_settings();
    edit_settings_locked(writer, edit)
}

fn edit_settings_locked<T: SettingsWriter, R>(
    writer: &T,
    edit: impl FnOnce(&mut UserPreferences) -> Result<R, String>,
) -> Result<(PreferencesSnapshot, R), String> {
    let previous = writer.read_settings();
    let mut prefs = previous.clone();
    let result = edit(&mut prefs)?;
    writer.normalize_settings(&mut prefs)?;
    for (changed, binding, allow_shift) in [
        (
            previous.dictation_hotkey != prefs.dictation_hotkey,
            &prefs.dictation_hotkey,
            false,
        ),
        (
            previous.qa_hotkey != prefs.qa_hotkey,
            &prefs.qa_hotkey,
            false,
        ),
        (
            previous.translation_hotkey != prefs.translation_hotkey,
            &prefs.translation_hotkey,
            true,
        ),
    ] {
        if changed {
            crate::shortcut_binding::validate_binding(binding)
                .map_err(|error| error.to_string())?;
            if !allow_shift {
                reject_bare_shift_dictation_shortcut(binding)?;
            }
        }
    }
    reject_hotkey_collisions(&prefs)?;
    if prefs == previous {
        // Style edits still need invalidation, but unrelated custom prompt
        // writes must not depend on rewriting preferences or the vault.
        writer.publish_settings(&prefs);
        return Ok((writer.read_snapshot(), result));
    }
    write_with_provider_sync(writer, &previous, &prefs)?;
    if previous.translation_hotkey != prefs.translation_hotkey {
        if let Err(error) = writer.refresh_translation_hotkey() {
            let rollback = write_with_provider_sync(writer, &prefs, &previous);
            let restore_runtime = writer.refresh_translation_hotkey();
            // An error can leave an accepted roll-forward state. Always expose
            // the actual final snapshot so other WebViews can reconcile it.
            let actual = writer.read_settings();
            refresh_other_hotkeys(writer, &previous, &actual);
            writer.publish_settings(&actual);
            let mut error = error;
            if let Err(rollback_error) = rollback {
                error.push_str(&format!(
                    "; failed to restore preferences: {rollback_error}"
                ));
            }
            if let Err(restore_error) = restore_runtime {
                error.push_str(&format!(
                    "; failed to restore translation hotkey: {restore_error}"
                ));
            }
            return Err(error);
        }
    }
    refresh_other_hotkeys(writer, &previous, &prefs);
    writer.publish_settings(&prefs);
    Ok((writer.read_snapshot(), result))
}

/// Pack metadata and its derived preferences are committed under the same
/// operation lock. Only active-pack selection is editable through this seam.
pub(crate) fn edit_style_settings<T: SettingsWriter, R>(
    writer: &T,
    packs: &crate::persistence::StylePackStore,
    edit: impl FnOnce(&mut String) -> Result<R, String>,
) -> Result<(PreferencesSnapshot, R), String> {
    let _commit = writer.lock_settings();
    let previous = packs.snapshot();
    let mut result = edit_settings_locked(writer, |prefs| edit(&mut prefs.active_style_pack_id));
    let attempted = packs.snapshot();
    if let Err(error) = &mut result {
        if attempted != previous {
            if let Err(restore_error) = packs.restore(previous.clone()) {
                error.push_str(&format!("; failed to restore style packs: {restore_error}"));
                // If pack restoration failed, reconcile preferences with the
                // retained pack metadata and expose the actual final state.
                if let Err(reconcile_error) = edit_settings_locked(writer, |_| Ok(())) {
                    error.push_str(&format!(
                        "; failed to reconcile style preferences: {reconcile_error}"
                    ));
                }
            }
        }
        writer.publish_settings(&writer.read_settings());
    }
    let accepted = packs.snapshot();
    for pack in previous.iter().chain(&attempted) {
        if !accepted.iter().any(|installed| installed.id == pack.id) {
            if let Err(error) = packs.cleanup_assets(&pack.id) {
                // Cleanup failure leaves unused assets, never broken references
                // or a falsely rejected metadata/preferences commit.
                log::warn!("[style-pack] unused asset cleanup failed: {error}");
            }
        }
    }
    result
}

fn refresh_other_hotkeys<T: SettingsWriter>(
    writer: &T,
    previous: &UserPreferences,
    prefs: &UserPreferences,
) {
    if previous.dictation_hotkey != prefs.dictation_hotkey
        || previous.dictation_hotkey_mode != prefs.dictation_hotkey_mode
    {
        writer.refresh_dictation_hotkey();
    }
    if previous.qa_hotkey != prefs.qa_hotkey {
        writer.refresh_qa_hotkey();
    }
}

/// All command/tray edits run off the native main thread: translation
/// registration may need a main-thread callback while the commit is held.
pub(crate) async fn edit_preferences<R: Send + 'static>(
    coord: Arc<Coordinator>,
    app: AppHandle,
    edit: impl FnOnce(&Coordinator, &mut UserPreferences) -> Result<R, String> + Send + 'static,
) -> Result<(PreferencesSnapshot, R), PressInsertError> {
    tauri::async_runtime::spawn_blocking(move || {
        edit_settings(
            &DesktopSettings {
                coord: &coord,
                app: &app,
            },
            |prefs| edit(&coord, prefs),
        )
    })
    .await
    .map_err(|error| PressInsertError::Internal(error.to_string()))?
    .map_err(Into::into)
}

pub(crate) async fn edit_style_preferences<R: Send + 'static>(
    coord: Arc<Coordinator>,
    app: AppHandle,
    edit: impl FnOnce(&Coordinator, &mut String) -> Result<R, String> + Send + 'static,
) -> Result<(PreferencesSnapshot, R), PressInsertError> {
    tauri::async_runtime::spawn_blocking(move || {
        edit_style_settings(
            &DesktopSettings {
                coord: &coord,
                app: &app,
            },
            coord.style_packs(),
            |active_id| edit(&coord, active_id),
        )
    })
    .await
    .map_err(|error| PressInsertError::Internal(error.to_string()))?
    .map_err(Into::into)
}

#[tauri::command]
pub async fn update_settings(
    coord: CoordinatorState<'_>,
    app: AppHandle,
    changes: PreferencesPatch,
) -> Result<PreferencesSnapshot, PressInsertError> {
    if changes.touches_voice_input() {
        return Err(crate::voice_input::unavailable_error());
    }
    let (accepted, ()) = edit_preferences(coord.inner().clone(), app, move |_, prefs| {
        if let Some(rules) = &changes.rapid_rules {
            if rules.separator.chars().count() > 24 || rules.sentence_end.chars().count() > 24 {
                return Err(
                    "Rapid separator and sentence end must be at most 24 characters".into(),
                );
            }
        }
        changes.apply(prefs);
        Ok(())
    })
    .await?;
    Ok(accepted)
}
