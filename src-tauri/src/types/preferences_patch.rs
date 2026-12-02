use std::collections::HashMap;

use serde::{Deserialize, Deserializer};

use super::insert::PasteShortcut;
use super::{HotkeyMode, ShortcutBinding, UserPreferences};

/// Only editable fields cross the command seam. Derived hotkey/style fields
/// remain owned by the native commit, never copied from a WebView snapshot.
#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct PreferencesPatch {
    pub rapid_rules: Option<super::user_preferences::RapidRules>,
    pub dictation_hotkey_mode: Option<HotkeyMode>,
    pub dictation_hotkey: Option<ShortcutBinding>,
    pub qa_hotkey: Option<ShortcutBinding>,
    pub translation_hotkey: Option<ShortcutBinding>,
    pub launch_at_login: Option<bool>,
    pub mute_during_recording: Option<bool>,
    pub audio_cue_on_record: Option<bool>,
    pub microphone_device_name: Option<String>,
    pub active_asr_provider: Option<String>,
    pub active_llm_provider: Option<String>,
    pub llm_thinking_enabled: Option<bool>,
    pub paste_shortcut: Option<PasteShortcut>,
    pub allow_non_tsf_insertion_fallback: Option<bool>,
    pub translation_target_language: Option<String>,
    pub output_language_variants: Option<HashMap<String, Option<String>>>,
    pub qa_save_history: Option<bool>,
    pub history_retention_days: Option<u32>,
    pub polish_context_window_minutes: Option<u32>,
    pub start_minimized: Option<bool>,
    pub streaming_insert: Option<bool>,
    pub streaming_insert_save_clipboard: Option<bool>,
    #[serde(deserialize_with = "nullable_edit")]
    pub history_max_entries: Option<Option<u32>>,
    pub record_audio_for_debug: Option<bool>,
    #[serde(deserialize_with = "nullable_edit")]
    pub audio_recording_max_entries: Option<Option<u32>>,
}

fn nullable_edit<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

impl PreferencesPatch {
    /// Dictation, QA, translation, microphone, and polish edits.
    /// Rapid rules, launch-at-login, and start-minimized stay editable.
    pub fn touches_voice_input(&self) -> bool {
        self.dictation_hotkey_mode.is_some()
            || self.dictation_hotkey.is_some()
            || self.qa_hotkey.is_some()
            || self.translation_hotkey.is_some()
            || self.mute_during_recording.is_some()
            || self.audio_cue_on_record.is_some()
            || self.microphone_device_name.is_some()
            || self.active_asr_provider.is_some()
            || self.active_llm_provider.is_some()
            || self.llm_thinking_enabled.is_some()
            || self.paste_shortcut.is_some()
            || self.allow_non_tsf_insertion_fallback.is_some()
            || self.translation_target_language.is_some()
            || self.output_language_variants.is_some()
            || self.qa_save_history.is_some()
            || self.history_retention_days.is_some()
            || self.polish_context_window_minutes.is_some()
            || self.streaming_insert.is_some()
            || self.streaming_insert_save_clipboard.is_some()
            || self.history_max_entries.is_some()
            || self.record_audio_for_debug.is_some()
            || self.audio_recording_max_entries.is_some()
    }

    pub fn apply(self, prefs: &mut UserPreferences) {
        macro_rules! apply_fields {
            ($($field:ident),* $(,)?) => {
                $(if let Some(value) = self.$field { prefs.$field = value; })*
            };
        }
        apply_fields!(
            rapid_rules,
            dictation_hotkey,
            qa_hotkey,
            translation_hotkey,
            launch_at_login,
            mute_during_recording,
            audio_cue_on_record,
            microphone_device_name,
            active_asr_provider,
            active_llm_provider,
            llm_thinking_enabled,
            paste_shortcut,
            allow_non_tsf_insertion_fallback,
            translation_target_language,
            qa_save_history,
            history_retention_days,
            polish_context_window_minutes,
            start_minimized,
            streaming_insert,
            streaming_insert_save_clipboard,
            history_max_entries,
            record_audio_for_debug,
            audio_recording_max_entries,
        );
        if let Some(mode) = self.dictation_hotkey_mode {
            prefs.dictation_hotkey_mode = mode;
        }
        if let Some(variants) = self.output_language_variants {
            for (family, variant) in variants {
                match variant.filter(|value| !value.is_empty()) {
                    Some(value) => {
                        prefs.output_language_variants.insert(family, value);
                    }
                    None => {
                        prefs.output_language_variants.remove(&family);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_edits_are_distinguished_from_rapid_and_launch_edits() {
        let mut patch = PreferencesPatch::default();
        patch.rapid_rules = Some(Default::default());
        patch.launch_at_login = Some(true);
        patch.start_minimized = Some(false);
        assert!(!patch.touches_voice_input());
        patch.dictation_hotkey_mode = Some(HotkeyMode::Hold);
        assert!(patch.touches_voice_input());
    }

    #[test]
    fn absent_limits_are_preserved_and_null_clears_only_the_edited_limit() {
        let mut prefs = UserPreferences {
            history_max_entries: Some(12),
            audio_recording_max_entries: Some(20),
            ..Default::default()
        };
        serde_json::from_str::<PreferencesPatch>(r#"{"historyMaxEntries":null}"#)
            .unwrap()
            .apply(&mut prefs);
        assert_eq!(prefs.history_max_entries, None);
        assert_eq!(prefs.audio_recording_max_entries, Some(20));
    }

    #[test]
    fn editing_one_language_family_preserves_other_families() {
        let mut prefs = UserPreferences::default();
        prefs
            .output_language_variants
            .insert("en".into(), "en-GB".into());
        prefs
            .output_language_variants
            .insert("zh".into(), "zh-Hant-TW".into());
        serde_json::from_str::<PreferencesPatch>(
            r#"{"outputLanguageVariants":{"en":null,"fr":"fr-FR"}}"#,
        )
        .unwrap()
        .apply(&mut prefs);
        assert!(!prefs.output_language_variants.contains_key("en"));
        assert_eq!(prefs.output_language_variants["zh"], "zh-Hant-TW");
        assert_eq!(prefs.output_language_variants["fr"], "fr-FR");
    }

    #[test]
    fn obsolete_full_snapshot_and_derived_fields_are_rejected() {
        assert!(serde_json::from_str::<PreferencesPatch>(r#"{"hotkey":{"mode":"hold"}}"#).is_err());
        assert!(serde_json::from_str::<PreferencesPatch>(r#"{"hotkeyMode":"hold"}"#).is_err());
        assert!(serde_json::from_str::<PreferencesPatch>(r#"{"defaultMode":"raw"}"#).is_err());
    }

    #[test]
    fn dictation_hotkey_mode_is_applied_directly() {
        let mut prefs = UserPreferences::default();

        serde_json::from_str::<PreferencesPatch>(r#"{"dictationHotkeyMode":"hold"}"#)
            .unwrap()
            .apply(&mut prefs);

        assert_eq!(prefs.dictation_hotkey_mode, HotkeyMode::Hold);
    }
}
