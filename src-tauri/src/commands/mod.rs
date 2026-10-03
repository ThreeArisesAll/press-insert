use std::sync::Arc;

use parking_lot::Mutex;
use tauri::State;

pub(crate) use serde::Serialize;
pub(crate) use tauri::{AppHandle, Emitter, Manager, Window};

pub(crate) use crate::coordinator::Coordinator;
pub(crate) use crate::error::PressInsertError;
pub(crate) use crate::net;
pub(crate) use crate::permissions::{self, PermissionStatus};
pub(crate) use crate::persistence::{
    sync_style_pack_preferences, CredentialAccount, CredentialsVault,
};
pub(crate) use crate::types::{
    builtin_style_pack_id, default_active_style_pack_id, ComboBinding, CorrectionRule,
    CredentialsStatus, DictationSession, DictionaryEntry, HotkeyCapability, HotkeyStatus,
    PolishMode, ShortcutBinding, StylePack, StylePackRuntimeDiagnostics, StyleSystemPrompts,
    SupportedVariants, UserPreferences, VocabPresetStore, WindowsImeStatus,
};

// Submodules are `pub` so `main.rs` can reference each command by its full
// path (e.g. `commands::credentials::get_credentials`), making command sources
// trivially grep-traceable. No wildcard re-exports — new `pub` items in a
// submodule stay in their own namespace and never silently leak into the flat
// `commands::` namespace.
pub mod credentials;
pub mod dictation;
pub mod dictionary;
pub mod history;
pub mod hotkeys;
pub mod misc;
pub mod permissions_cmds;
pub mod providers;
pub mod qa;
pub mod settings;
pub mod style_packs;

// Crate-internal hotkey helpers shared across sibling submodules via `use super::*`.
pub(crate) use hotkeys::{
    reject_bare_shift_dictation_shortcut, reject_hotkey_collisions,
    sync_dictation_hotkey_legacy_fields,
};
// Crate-internal helper used by `tray.rs` via `commands::activate_builtin_style_mode`.
pub(crate) use style_packs::activate_builtin_style_mode;

pub(crate) type CoordinatorState<'a> = State<'a, Arc<Coordinator>>;
pub type TrayMicrophoneMenuState = Mutex<Vec<TrayMicrophoneMenuItem>>;

pub struct TrayMicrophoneMenuItem {
    pub id: String,
    pub device_name: String,
    pub item: tauri::menu::CheckMenuItem<tauri::Wry>,
}

pub fn sync_tray_microphone_selection(items: &[TrayMicrophoneMenuItem], device_name: &str) {
    for item in items {
        let _ = item.item.set_checked(item.device_name == device_name);
    }
}

pub(crate) fn is_valid_session_id(s: &str) -> bool {
    // ponytail: uuid crate already validates hex+dash format; len==36 rejects
    // simple/braced/URN forms that parse_str would also accept.
    s.len() == 36 && uuid::Uuid::parse_str(s).is_ok()
}

/// Returns the full set of supported language variants for the frontend to render
/// the variant selection UI. Variant guidance text (prompt-only) is NOT included.
#[tauri::command]
pub fn get_supported_language_variants() -> SupportedVariants {
    SupportedVariants::from_static()
}

#[cfg(test)]
mod tests {
    use super::is_valid_session_id;
    use crate::asr_provider::{active_from_snapshot, configured as asr_configured_for_provider};
    use crate::commands::settings::{edit_settings, SettingsWriter};
    use crate::persistence::CredentialsSnapshot;
    use crate::types::{
        ComboBinding, HotkeyBinding, HotkeyMode, HotkeyTrigger, PreferencesSnapshot,
        ShortcutBinding, UserPreferences,
    };
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Mutex;
    use std::thread;

    use crate::llm_provider::configured as llm_configured_for_provider;
    use crate::provider_models::{models_url, parse_openai_model_ids as parse_model_ids};

    #[derive(Default)]
    struct FakeSettingsWriter {
        updates: parking_lot::Mutex<()>,
        revision: std::sync::atomic::AtomicU64,
        published: Mutex<Vec<UserPreferences>>,
        translation_refresh_errors: Mutex<Vec<Option<String>>>,
        saved: Mutex<Option<UserPreferences>>,
        active_provider_syncs: Mutex<Vec<(String, String)>>,
        write_settings_errors: Mutex<Vec<Option<String>>>,
        active_provider_sync_errors: Mutex<Vec<Option<String>>>,
        dictation_refreshes: Mutex<u32>,
        qa_refreshes: Mutex<u32>,
        combo_refreshes: Mutex<u32>,
        translation_refreshes: Mutex<u32>,
    }

    fn snapshot() -> CredentialsSnapshot {
        CredentialsSnapshot::default()
    }

    #[test]
    fn credentials_status_follows_active_asr_provider_requirements() {
        let volcengine = CredentialsSnapshot {
            volcengine_app_key: Some("app".into()),
            volcengine_access_key: Some("access".into()),
            ..snapshot()
        };
        assert!(asr_configured_for_provider("volcengine", &volcengine));

        let preset_key_only = CredentialsSnapshot {
            asr_api_key: Some("key".into()),
            ..snapshot()
        };
        assert!(asr_configured_for_provider("whisper", &preset_key_only));
        assert!(asr_configured_for_provider("groq", &preset_key_only));
        assert!(asr_configured_for_provider(
            "xiaomi-mimo-asr",
            &preset_key_only
        ));
        assert!(asr_configured_for_provider(
            crate::asr::bailian::PROVIDER_ID,
            &preset_key_only
        ));

        let whisper_official_keyless = CredentialsSnapshot {
            asr_endpoint: Some("https://api.openai.com/v1".into()),
            asr_model: Some("whisper-1".into()),
            ..snapshot()
        };
        assert!(!asr_configured_for_provider(
            "whisper",
            &whisper_official_keyless
        ));
        assert!(!asr_configured_for_provider(
            crate::asr::bailian::PROVIDER_ID,
            &whisper_official_keyless
        ));

        let whisper_keyless_custom = CredentialsSnapshot {
            asr_endpoint: Some("http://localhost:9000/v1".into()),
            asr_model: Some("whisper-1".into()),
            ..snapshot()
        };
        assert!(asr_configured_for_provider(
            "whisper",
            &whisper_keyless_custom
        ));
    }

    #[test]
    fn credentials_status_accepts_keyless_custom_llm_only() {
        let hosted_key_only = CredentialsSnapshot {
            ark_api_key: Some("key".into()),
            ..snapshot()
        };
        assert!(llm_configured_for_provider("deepseek", &hosted_key_only));
        assert!(llm_configured_for_provider("openai", &hosted_key_only));

        let keyless_ready = CredentialsSnapshot {
            ark_endpoint: Some("http://localhost:11434/v1".into()),
            ark_model_id: Some("qwen".into()),
            ..snapshot()
        };
        assert!(llm_configured_for_provider("custom", &keyless_ready));
        assert!(llm_configured_for_provider("self-hosted", &keyless_ready));
        assert!(llm_configured_for_provider(
            "openrouterFree",
            &keyless_ready
        ));

        let hosted_keyless = CredentialsSnapshot {
            ark_endpoint: Some("https://openrouter.ai/api/v1".into()),
            ark_model_id: Some("qwen/qwen3-coder:free".into()),
            ..snapshot()
        };
        assert!(!llm_configured_for_provider(
            "openrouterFree",
            &hosted_keyless
        ));

        let hosted_ready = CredentialsSnapshot {
            ark_api_key: Some("key".into()),
            ark_endpoint: Some("https://openrouter.ai/api/v1/chat/completions".into()),
            ark_model_id: Some("qwen/qwen3-coder:free".into()),
            ..snapshot()
        };
        assert!(llm_configured_for_provider("openrouterFree", &hosted_ready));

        let key_without_endpoint = CredentialsSnapshot {
            ark_api_key: Some("key".into()),
            ark_model_id: Some("qwen".into()),
            ..snapshot()
        };
        assert!(!llm_configured_for_provider(
            "custom",
            &key_without_endpoint
        ));

        let endpoint_without_model = CredentialsSnapshot {
            ark_endpoint: Some("http://localhost:11434/v1".into()),
            ..snapshot()
        };
        assert!(!llm_configured_for_provider(
            "custom",
            &endpoint_without_model
        ));
    }

    impl SettingsWriter for FakeSettingsWriter {
        fn lock_settings(&self) -> parking_lot::MutexGuard<'_, ()> {
            self.updates.lock()
        }
        fn normalize_settings(&self, _: &mut UserPreferences) -> Result<(), String> {
            Ok(())
        }
        fn publish_settings(&self, prefs: &UserPreferences) {
            self.published.lock().unwrap().push(prefs.clone());
        }
        fn read_snapshot(&self) -> PreferencesSnapshot {
            PreferencesSnapshot {
                prefs: self.saved.lock().unwrap().clone().unwrap_or_default(),
                revision: self.revision.load(std::sync::atomic::Ordering::Relaxed),
            }
        }

        fn write_settings(&self, prefs: UserPreferences) -> Result<(), String> {
            if let Some(error) = {
                let mut errors = self.write_settings_errors.lock().unwrap();
                if errors.is_empty() {
                    None
                } else {
                    errors.remove(0)
                }
            } {
                return Err(error);
            }
            *self.saved.lock().unwrap() = Some(prefs);
            self.revision
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            Ok(())
        }

        fn sync_active_providers(&self, asr: &str, llm: &str) -> Result<(), String> {
            self.active_provider_syncs
                .lock()
                .unwrap()
                .push((asr.to_string(), llm.to_string()));
            if let Some(error) = {
                let mut errors = self.active_provider_sync_errors.lock().unwrap();
                if errors.is_empty() {
                    None
                } else {
                    errors.remove(0)
                }
            } {
                return Err(error);
            }
            Ok(())
        }

        fn refresh_dictation_hotkey(&self) {
            *self.dictation_refreshes.lock().unwrap() += 1;
        }

        fn refresh_qa_hotkey(&self) {
            *self.qa_refreshes.lock().unwrap() += 1;
        }

        fn refresh_combo_hotkey(&self) {
            *self.combo_refreshes.lock().unwrap() += 1;
        }

        fn refresh_translation_hotkey(&self) -> Result<(), String> {
            *self.translation_refreshes.lock().unwrap() += 1;
            let mut errors = self.translation_refresh_errors.lock().unwrap();
            match if errors.is_empty() {
                None
            } else {
                errors.remove(0)
            } {
                Some(error) => Err(error),
                None => Ok(()),
            }
        }
    }

    #[test]
    fn style_only_edit_publishes_without_writing_unchanged_preferences() {
        let writer = FakeSettingsWriter::default();
        *writer.write_settings_errors.lock().unwrap() = vec![Some("prefs disk unavailable".into())];
        let (accepted, result) = edit_settings(&writer, |_| Ok("custom prompt saved")).unwrap();
        assert_eq!(result, "custom prompt saved");
        assert_eq!(accepted.prefs, UserPreferences::default());
        assert_eq!(accepted.revision, 0);
        assert!(writer.saved.lock().unwrap().is_none());
        assert_eq!(writer.write_settings_errors.lock().unwrap().len(), 1);
        assert!(writer.active_provider_syncs.lock().unwrap().is_empty());
        assert_eq!(writer.published.lock().unwrap().len(), 1);
    }

    #[test]
    fn preference_edits_from_independent_writers_preserve_both_fields() {
        use std::sync::mpsc;
        use std::time::Duration;
        let writer = FakeSettingsWriter::default();
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let (second_tx, second_rx) = mpsc::channel();
        thread::scope(|scope| {
            let first_writer = &writer;
            let first = scope.spawn(move || {
                edit_settings(first_writer, |prefs| {
                    entered_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                    prefs.active_llm_provider = "openai".into();
                    Ok(())
                })
            });
            entered_rx.recv().unwrap();
            let second_writer = &writer;
            let second = scope.spawn(move || {
                let result = edit_settings(second_writer, |prefs| {
                    prefs.microphone_device_name = "tray-microphone".into();
                    Ok(())
                });
                second_tx.send(()).unwrap();
                result
            });
            let serialized = second_rx.recv_timeout(Duration::from_millis(50)).is_err();
            release_tx.send(()).unwrap();
            let first_accepted = first.join().unwrap().unwrap().0;
            let second_accepted = second.join().unwrap().unwrap().0;
            assert!(first_accepted.revision < second_accepted.revision);
            assert_eq!(first_accepted.prefs.microphone_device_name, "");
            assert_eq!(
                second_accepted.prefs.microphone_device_name,
                "tray-microphone"
            );
            assert!(serialized, "second writer must wait for the first commit");
        });
        let saved = writer.read_settings();
        assert_eq!(saved.active_llm_provider, "openai");
        assert_eq!(saved.microphone_device_name, "tray-microphone");
        let published = writer.published.lock().unwrap();
        assert_eq!(published.len(), 2);
        assert_eq!(published[1].microphone_device_name, "tray-microphone");
        assert_eq!(published[1].active_llm_provider, "openai");
    }

    #[test]
    fn translation_registration_failure_restores_mixed_edit_and_provider_selection() {
        let writer = FakeSettingsWriter::default();
        let previous = writer.read_settings();
        *writer.translation_refresh_errors.lock().unwrap() =
            vec![Some("registration failed".into()), None];
        let error = edit_settings(&writer, |prefs| {
            prefs.active_asr_provider = "whisper".into();
            prefs.microphone_device_name = "new-microphone".into();
            prefs.dictation_hotkey = ShortcutBinding {
                primary: "D".into(),
                modifiers: vec!["ctrl".into()],
            };
            prefs.qa_hotkey = ShortcutBinding {
                primary: "Q".into(),
                modifiers: vec!["ctrl".into()],
            };
            prefs.translation_hotkey = ShortcutBinding {
                primary: "T".into(),
                modifiers: vec!["ctrl".into()],
            };
            Ok(())
        })
        .unwrap_err();
        assert_eq!(error, "registration failed");
        assert_eq!(
            serde_json::to_value(writer.read_settings()).unwrap(),
            serde_json::to_value(previous.clone()).unwrap()
        );
        assert_eq!(
            writer.active_provider_syncs.lock().unwrap().as_slice(),
            &[
                ("whisper".into(), previous.active_llm_provider.clone()),
                (previous.active_asr_provider, previous.active_llm_provider)
            ]
        );
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.translation_refreshes.lock().unwrap(), 2);
        assert_eq!(writer.published.lock().unwrap().len(), 1);
    }

    #[test]
    fn failed_translation_rollback_applies_hotkeys_for_the_actual_retained_state() {
        let writer = FakeSettingsWriter::default();
        *writer.translation_refresh_errors.lock().unwrap() =
            vec![Some("registration failed".into()), None];
        *writer.write_settings_errors.lock().unwrap() =
            vec![None, Some("rollback write failed".into())];
        let error = edit_settings(&writer, |prefs| {
            prefs.dictation_hotkey = ShortcutBinding {
                primary: "D".into(),
                modifiers: vec!["ctrl".into()],
            };
            prefs.qa_hotkey = ShortcutBinding {
                primary: "Q".into(),
                modifiers: vec!["ctrl".into()],
            };
            prefs.translation_hotkey = ShortcutBinding {
                primary: "T".into(),
                modifiers: vec!["ctrl".into()],
            };
            Ok(())
        })
        .unwrap_err();
        assert!(error.contains("rollback write failed"));
        let actual = writer.read_settings();
        assert_eq!(actual.dictation_hotkey.primary, "D");
        assert_eq!(actual.qa_hotkey.primary, "Q");
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 1);
        assert_eq!(*writer.combo_refreshes.lock().unwrap(), 1);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 1);
        assert_eq!(
            writer.published.lock().unwrap()[0].dictation_hotkey.primary,
            "D"
        );
    }

    #[test]
    fn scoped_hotkey_edits_retain_bare_shift_and_format_validation() {
        for qa in [false, true] {
            let writer = FakeSettingsWriter::default();
            let error = edit_settings(&writer, |prefs| {
                let binding = ShortcutBinding {
                    primary: "Shift".into(),
                    modifiers: vec![],
                };
                if qa {
                    prefs.qa_hotkey = binding;
                } else {
                    prefs.dictation_hotkey = binding;
                }
                Ok(())
            })
            .unwrap_err();
            assert!(error.contains("translation hotkey"));
            assert!(writer.saved.lock().unwrap().is_none());
            assert!(writer.published.lock().unwrap().is_empty());
        }
        let writer = FakeSettingsWriter::default();
        assert!(edit_settings(&writer, |prefs| {
            prefs.translation_hotkey = ShortcutBinding {
                primary: "not-a-key".into(),
                modifiers: vec![],
            };
            Ok(())
        })
        .is_err());
        assert!(writer.saved.lock().unwrap().is_none());
    }

    #[test]
    fn models_url_accepts_base_or_chat_endpoint() {
        assert_eq!(
            models_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/models"
        );
        assert_eq!(
            models_url("https://api.openai.com/v1/chat/completions"),
            "https://api.openai.com/v1/models"
        );
    }

    #[test]
    fn parse_model_ids_sorts_and_deduplicates() {
        let models =
            parse_model_ids(r#"{ "data": [{ "id": "b" }, { "id": "a" }, { "id": "b" }] }"#)
                .unwrap();
        assert_eq!(models, vec!["a".to_string(), "b".to_string()]);
    }

    #[test]
    fn persist_settings_refreshes_changed_hotkey_pipelines() {
        let writer = FakeSettingsWriter::default();
        let previous = UserPreferences::default();
        *writer.saved.lock().unwrap() = Some(previous);
        let prefs = UserPreferences {
            dictation_hotkey: ShortcutBinding {
                primary: "D".to_string(),
                modifiers: vec!["ctrl".to_string()],
            },
            qa_hotkey: ShortcutBinding {
                primary: "Q".to_string(),
                modifiers: vec!["ctrl".to_string(), "alt".to_string()],
            },
            translation_hotkey: ShortcutBinding {
                primary: "T".to_string(),
                modifiers: vec!["ctrl".to_string(), "alt".to_string()],
            },
            hotkey: HotkeyBinding {
                trigger: HotkeyTrigger::Custom,
                mode: HotkeyMode::Hold,
                ..Default::default()
            },
            ..Default::default()
        };

        edit_settings(&writer, |next| {
            *next = prefs.clone();
            Ok(())
        })
        .unwrap();

        let saved = writer
            .saved
            .lock()
            .unwrap()
            .clone()
            .expect("settings saved");
        assert_eq!(saved.hotkey.trigger, HotkeyTrigger::Custom);
        assert_eq!(saved.hotkey.mode, prefs.hotkey.mode);
        assert_eq!(
            saved.dictation_hotkey.primary,
            prefs.dictation_hotkey.primary
        );
        assert_eq!(saved.qa_hotkey.primary, "Q");
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 1);
        assert_eq!(*writer.combo_refreshes.lock().unwrap(), 1);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 1);
        assert_eq!(*writer.translation_refreshes.lock().unwrap(), 1);
    }

    #[test]
    fn persist_settings_syncs_active_providers_without_hotkey_refresh() {
        let writer = FakeSettingsWriter::default();
        let previous = UserPreferences::default();
        *writer.saved.lock().unwrap() = Some(previous.clone());
        let prefs = UserPreferences {
            active_asr_provider: "whisper".to_string(),
            active_llm_provider: "codex_oauth".to_string(),
            microphone_device_name: "External Mic".to_string(),
            hotkey: previous.hotkey,
            dictation_hotkey: previous.dictation_hotkey,
            qa_hotkey: previous.qa_hotkey,
            translation_hotkey: previous.translation_hotkey,
            ..Default::default()
        };

        edit_settings(&writer, |next| {
            *next = prefs.clone();
            Ok(())
        })
        .unwrap();

        let saved = writer
            .saved
            .lock()
            .unwrap()
            .clone()
            .expect("settings saved");
        assert_eq!(saved.active_asr_provider, prefs.active_asr_provider);
        assert_eq!(saved.active_llm_provider, prefs.active_llm_provider);
        assert_eq!(saved.microphone_device_name, prefs.microphone_device_name);
        assert_eq!(
            writer.active_provider_syncs.lock().unwrap().clone(),
            vec![(
                prefs.active_asr_provider.clone(),
                prefs.active_llm_provider.clone()
            )]
        );
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.combo_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.translation_refreshes.lock().unwrap(), 0);
    }

    #[test]
    fn persist_settings_does_not_save_when_active_asr_sync_fails() {
        let writer = FakeSettingsWriter::default();
        let previous = UserPreferences::default();
        *writer.saved.lock().unwrap() = Some(previous.clone());
        *writer.active_provider_sync_errors.lock().unwrap() = vec![Some("sync failed".to_string())];
        let prefs = UserPreferences {
            active_asr_provider: "whisper".to_string(),
            microphone_device_name: "External Mic".to_string(),
            hotkey: previous.hotkey,
            dictation_hotkey: previous.dictation_hotkey,
            qa_hotkey: previous.qa_hotkey,
            translation_hotkey: previous.translation_hotkey,
            ..Default::default()
        };

        let error = edit_settings(&writer, |next| {
            *next = prefs;
            Ok(())
        })
        .unwrap_err();

        assert_eq!(error, "sync failed");
        let saved = writer
            .saved
            .lock()
            .unwrap()
            .clone()
            .expect("previous settings remain saved");
        assert_eq!(saved.active_asr_provider, previous.active_asr_provider);
        assert_eq!(
            saved.microphone_device_name,
            previous.microphone_device_name
        );
        assert_eq!(
            writer.active_provider_syncs.lock().unwrap().clone(),
            vec![("whisper".to_string(), previous.active_llm_provider.clone())]
        );
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.combo_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.translation_refreshes.lock().unwrap(), 0);
    }

    #[test]
    fn persist_settings_restores_active_asr_provider_when_save_fails_after_sync() {
        let writer = FakeSettingsWriter::default();
        let previous = UserPreferences::default();
        *writer.saved.lock().unwrap() = Some(previous.clone());
        *writer.write_settings_errors.lock().unwrap() = vec![Some("save failed".to_string())];
        let prefs = UserPreferences {
            active_asr_provider: "whisper".to_string(),
            microphone_device_name: "External Mic".to_string(),
            hotkey: previous.hotkey,
            dictation_hotkey: previous.dictation_hotkey,
            qa_hotkey: previous.qa_hotkey,
            translation_hotkey: previous.translation_hotkey,
            ..Default::default()
        };

        let error = edit_settings(&writer, |next| {
            *next = prefs;
            Ok(())
        })
        .unwrap_err();

        assert_eq!(error, "save failed");
        let saved = writer
            .saved
            .lock()
            .unwrap()
            .clone()
            .expect("previous settings remain saved");
        assert_eq!(saved.active_asr_provider, previous.active_asr_provider);
        assert_eq!(
            saved.microphone_device_name,
            previous.microphone_device_name
        );
        assert_eq!(
            writer.active_provider_syncs.lock().unwrap().clone(),
            vec![
                ("whisper".to_string(), previous.active_llm_provider.clone()),
                (
                    previous.active_asr_provider.clone(),
                    previous.active_llm_provider.clone()
                )
            ]
        );
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.combo_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.translation_refreshes.lock().unwrap(), 0);
    }

    #[test]
    fn persist_settings_keeps_new_active_asr_provider_when_rollback_fails() {
        let writer = FakeSettingsWriter::default();
        let previous = UserPreferences::default();
        *writer.saved.lock().unwrap() = Some(previous.clone());
        *writer.write_settings_errors.lock().unwrap() = vec![Some("save failed".to_string()), None];
        *writer.active_provider_sync_errors.lock().unwrap() =
            vec![None, Some("rollback failed".to_string())];
        let prefs = UserPreferences {
            active_asr_provider: "whisper".to_string(),
            microphone_device_name: "External Mic".to_string(),
            hotkey: previous.hotkey,
            dictation_hotkey: previous.dictation_hotkey,
            qa_hotkey: previous.qa_hotkey,
            translation_hotkey: previous.translation_hotkey,
            ..Default::default()
        };

        edit_settings(&writer, |next| {
            *next = prefs.clone();
            Ok(())
        })
        .expect("settings remain consistent");

        let saved = writer
            .saved
            .lock()
            .unwrap()
            .clone()
            .expect("new settings saved");
        assert_eq!(saved.active_asr_provider, prefs.active_asr_provider);
        assert_eq!(saved.microphone_device_name, prefs.microphone_device_name);
        assert_eq!(
            writer.active_provider_syncs.lock().unwrap().clone(),
            vec![
                ("whisper".to_string(), previous.active_llm_provider.clone()),
                (
                    previous.active_asr_provider.clone(),
                    previous.active_llm_provider.clone()
                )
            ]
        );
        assert_eq!(*writer.dictation_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.combo_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.qa_refreshes.lock().unwrap(), 0);
        assert_eq!(*writer.translation_refreshes.lock().unwrap(), 0);
    }

    #[test]
    fn sync_dictation_hotkey_sets_modifier_trigger_and_clears_combo() {
        let mut prefs = UserPreferences {
            hotkey: HotkeyBinding {
                trigger: HotkeyTrigger::Custom,
                mode: HotkeyMode::Toggle,
                keys: None,
            },
            custom_combo_hotkey: Some(ComboBinding {
                primary: "D".into(),
                modifiers: vec!["cmd".into(), "shift".into()],
            }),
            dictation_hotkey: ShortcutBinding {
                primary: "RightControl".into(),
                modifiers: vec![],
            },
            ..Default::default()
        };

        super::sync_dictation_hotkey_legacy_fields(&mut prefs);

        assert_eq!(prefs.hotkey.trigger, HotkeyTrigger::RightControl);
        assert!(prefs.custom_combo_hotkey.is_none());
    }

    #[test]
    fn sync_dictation_hotkey_sets_custom_trigger_and_combo_binding() {
        let mut prefs = UserPreferences {
            hotkey: HotkeyBinding {
                trigger: HotkeyTrigger::RightControl,
                mode: HotkeyMode::Toggle,
                keys: None,
            },
            dictation_hotkey: ShortcutBinding {
                primary: "D".into(),
                modifiers: vec!["cmd".into(), "shift".into()],
            },
            ..Default::default()
        };

        super::sync_dictation_hotkey_legacy_fields(&mut prefs);

        assert_eq!(prefs.hotkey.trigger, HotkeyTrigger::Custom);
        let combo = prefs.custom_combo_hotkey.expect("combo binding saved");
        assert_eq!(combo.primary, "D");
        assert_eq!(
            combo.modifiers,
            vec!["cmd".to_string(), "shift".to_string()]
        );
    }

    #[test]
    fn sync_dictation_hotkey_clears_empty_custom_binding() {
        let mut prefs = UserPreferences {
            hotkey: HotkeyBinding {
                trigger: HotkeyTrigger::RightControl,
                mode: HotkeyMode::Toggle,
                keys: None,
            },
            custom_combo_hotkey: Some(ComboBinding {
                primary: "D".into(),
                modifiers: vec!["cmd".into(), "shift".into()],
            }),
            dictation_hotkey: ShortcutBinding {
                primary: " ".into(),
                modifiers: vec!["cmd".into()],
            },
            ..Default::default()
        };

        super::sync_dictation_hotkey_legacy_fields(&mut prefs);

        assert_eq!(prefs.hotkey.trigger, HotkeyTrigger::Custom);
        assert!(prefs.custom_combo_hotkey.is_none());
    }

    #[test]
    fn validate_combo_hotkey_rejects_bare_shift() {
        let result = super::hotkeys::validate_combo_hotkey(ComboBinding {
            primary: "Shift".into(),
            modifiers: vec![],
        });

        assert!(result.is_err());
    }

    #[test]
    fn combo_hotkey_bare_shift_rejection_matches_dictation_setter() {
        let binding = ShortcutBinding {
            primary: "Shift".into(),
            modifiers: vec![],
        };

        assert_eq!(
            super::reject_bare_shift_dictation_shortcut(&binding),
            Err("Shift single key can currently only be used for the translation hotkey".into())
        );
    }

    #[test]
    fn dictation_qa_overlap_rejects_same_modifier_only_binding() {
        let binding = ShortcutBinding {
            primary: "RightControl".into(),
            modifiers: vec![],
        };

        assert_eq!(
            super::hotkeys::reject_dictation_qa_hotkey_overlap(&binding, &binding),
            Err("QA hotkey cannot be the same as the dictation hotkey".into())
        );
    }

    #[test]
    fn dictation_qa_overlap_rejects_same_combo_binding() {
        let dictation = ShortcutBinding {
            primary: ";".into(),
            modifiers: vec!["ctrl".into(), "shift".into()],
        };
        let qa = ShortcutBinding {
            primary: ";".into(),
            modifiers: vec!["control".into(), "shift".into()],
        };

        assert_eq!(
            super::hotkeys::reject_dictation_qa_hotkey_overlap(&dictation, &qa),
            Err("QA hotkey cannot be the same as the dictation hotkey".into())
        );
    }

    #[test]
    fn dictation_qa_overlap_allows_distinct_bindings() {
        let dictation = ShortcutBinding {
            primary: "RightControl".into(),
            modifiers: vec![],
        };
        let qa = ShortcutBinding {
            primary: ";".into(),
            modifiers: vec!["ctrl".into(), "shift".into()],
        };

        assert!(super::hotkeys::reject_dictation_qa_hotkey_overlap(&dictation, &qa).is_ok());
    }

    #[test]
    fn dictation_translation_overlap_rejects_same_modifier_only_binding() {
        let binding = ShortcutBinding {
            primary: "RightControl".into(),
            modifiers: vec![],
        };

        assert_eq!(
            super::hotkeys::reject_dictation_translation_hotkey_overlap(&binding, &binding),
            Err("Translation hotkey cannot be the same as the dictation hotkey".into())
        );
    }

    #[test]
    fn dictation_translation_overlap_rejects_same_combo_binding() {
        let dictation = ShortcutBinding {
            primary: "T".into(),
            modifiers: vec!["ctrl".into(), "shift".into()],
        };
        let translation = ShortcutBinding {
            primary: "T".into(),
            modifiers: vec!["control".into(), "shift".into()],
        };

        assert_eq!(
            super::hotkeys::reject_dictation_translation_hotkey_overlap(&dictation, &translation),
            Err("Translation hotkey cannot be the same as the dictation hotkey".into())
        );
    }

    #[test]
    fn dictation_translation_overlap_allows_distinct_bindings() {
        let dictation = ShortcutBinding {
            primary: "RightControl".into(),
            modifiers: vec![],
        };
        let translation = ShortcutBinding {
            primary: "Shift".into(),
            modifiers: vec![],
        };

        assert!(super::hotkeys::reject_dictation_translation_hotkey_overlap(
            &dictation,
            &translation
        )
        .is_ok());
    }

    #[test]
    fn persist_settings_rejects_dictation_translation_overlap() {
        let writer = FakeSettingsWriter::default();
        let binding = ShortcutBinding {
            primary: "RightControl".into(),
            modifiers: vec![],
        };
        let prefs = UserPreferences {
            dictation_hotkey: binding.clone(),
            translation_hotkey: binding,
            ..Default::default()
        };

        assert_eq!(
            edit_settings(&writer, |next| {
                *next = prefs;
                Ok(())
            })
            .map(|_| ()),
            Err("Translation hotkey cannot be the same as the dictation hotkey".into())
        );
        assert!(writer.saved.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn fetch_provider_models_omits_authorization_when_api_key_is_empty() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let mut request = Vec::new();
            loop {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                request.extend_from_slice(&buf[..n]);
                if request.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            let request_text = String::from_utf8_lossy(&request);
            assert!(request_text.starts_with("GET /v1/models HTTP/1.1\r\n"));
            assert!(!request_text
                .to_ascii_lowercase()
                .contains("\r\nauthorization:"));

            let body = r#"{"data":[{"id":"m1"},{"id":"m2"}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
        });

        let provider = active_from_snapshot(
            "whisper".into(),
            &CredentialsSnapshot {
                asr_endpoint: Some(format!("http://{addr}/v1/audio/transcriptions")),
                asr_model: Some("whisper-1".into()),
                ..snapshot()
            },
        )
        .unwrap();
        let models = provider.list_models().await.unwrap();

        assert_eq!(models, vec!["m1".to_string(), "m2".to_string()]);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn fetch_provider_models_rejects_oversized_response_before_buffering() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let mut request = Vec::new();
            loop {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                request.extend_from_slice(&buf[..n]);
                if request.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            assert!(String::from_utf8_lossy(&request).starts_with("GET /v1/models HTTP/1.1\r\n"));
            stream
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 1048577\r\nConnection: close\r\n\r\n",
                )
                .unwrap();
        });

        let provider = active_from_snapshot(
            "whisper".into(),
            &CredentialsSnapshot {
                asr_endpoint: Some(format!("http://{addr}/v1/audio/transcriptions")),
                asr_model: Some("whisper-1".into()),
                ..snapshot()
            },
        )
        .unwrap();
        let error = provider.list_models().await.unwrap_err();

        assert_eq!(error, "providerResponseTooLarge");
        server.join().unwrap();
    }

    #[test]
    fn is_valid_session_id_accepts_canonical_uuid_v4() {
        assert!(is_valid_session_id("550e8400-e29b-41d4-a716-446655440000"));
        assert!(is_valid_session_id("550E8400-E29B-41D4-A716-446655440000"));
        assert!(is_valid_session_id("Abc12345-6789-abcd-EF01-234567890abc"));
    }

    #[test]
    fn is_valid_session_id_rejects_path_traversal_and_garbage() {
        assert!(!is_valid_session_id(""));
        assert!(!is_valid_session_id("../../etc/passwd"));
        assert!(!is_valid_session_id("..\\..\\windows\\system32"));
        assert!(!is_valid_session_id("550e8400-e29b-41d4-a716-44665544/000"));
        assert!(!is_valid_session_id("550e8400_e29b_41d4_a716_446655440000"));
        assert!(!is_valid_session_id("550e8400-e29b-41d4-a716-44665544000g"));
        assert!(!is_valid_session_id("550e8400-e29b-41d4-a716-44665544000"));
        assert!(!is_valid_session_id(
            "550e8400-e29b-41d4-a716-4466554400000"
        ));
        assert!(!is_valid_session_id(
            "550e8400-e29b-41d4-a716-44665544\x00000"
        ));
        assert!(!is_valid_session_id("%2e%2e/recordings/x"));
        assert!(!is_valid_session_id("/Users/attacker/secret.wav"));
    }

    #[test]
    fn get_supported_language_variants_returns_expected_structure() {
        let variants = super::get_supported_language_variants();
        assert_eq!(variants.languages.len(), 5);

        let names: Vec<&str> = variants.languages.iter().map(|l| l.name.as_str()).collect();
        assert!(names.contains(&"English"));
        assert!(names.contains(&"中文"));

        for lang in &variants.languages {
            assert!(!lang.key.is_empty());
            assert!(
                !lang.variants.is_empty(),
                "{:?} should have variants",
                lang.name
            );
            for variant in &lang.variants {
                assert!(!variant.key.is_empty());
                assert!(!variant.display_name.is_empty());
            }
        }

        // Sanity: the response type is serializable through Tauri.
        let _ = serde_json::to_value(&variants).expect("SupportedVariants serializes to JSON");
    }
}
