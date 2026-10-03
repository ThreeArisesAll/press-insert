use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::hotkey::{ComboBinding, HotkeyBinding, HotkeyTrigger, ShortcutBinding};
use super::insert::PasteShortcut;
use super::polish::PolishMode;
use super::style_pack::{builtin_style_pack_id, default_active_style_pack_id};
use super::style_prompts::{CustomStylePrompts, StyleSystemPrompts};

/// Defaults used only while reading the retired language preference fields.
fn legacy_default_language_variants() -> HashMap<String, String> {
    let mut m = HashMap::new();
    m.insert("English".into(), "en-US".into());
    m.insert("简体中文".into(), "zh-Hans-CN".into());
    m.insert("繁体中文".into(), "zh-Hant-TW".into());
    m.insert("Español".into(), "es-ES".into());
    m.insert("Français".into(), "fr-FR".into());
    m.insert("Português".into(), "pt-PT".into());
    m
}

fn default_history_retention_days() -> u32 {
    7
}

fn default_polish_context_window_minutes() -> u32 {
    5
}

fn default_active_asr_provider() -> String {
    "volcengine".into()
}

fn default_qa_hotkey() -> ShortcutBinding {
    ShortcutBinding::default_qa()
}

fn default_translation_hotkey() -> ShortcutBinding {
    ShortcutBinding {
        primary: "Shift".into(),
        modifiers: Vec::new(),
    }
}

fn legacy_default_working_languages() -> Vec<String> {
    vec!["English".into(), "简体中文".into()]
}

fn migrate_legacy_output_language_variants(
    working_languages: &[String],
    language_variants: &HashMap<String, String>,
) -> HashMap<String, String> {
    let selected = |language: &str| {
        working_languages
            .iter()
            .any(|candidate| candidate.trim() == language)
    };
    let mut output = HashMap::new();

    for (legacy_language, family) in [
        ("English", "en"),
        ("Español", "es"),
        ("Français", "fr"),
        ("Português", "pt"),
    ] {
        if selected(legacy_language) {
            if let Some(variant) = language_variants
                .get(legacy_language)
                .filter(|variant| !variant.trim().is_empty())
            {
                output.insert(family.to_string(), variant.clone());
            }
        }
    }

    let simplified = selected("简体中文");
    let traditional = selected("繁体中文");
    if simplified ^ traditional {
        let legacy_language = if simplified {
            "简体中文"
        } else {
            "繁体中文"
        };
        if let Some(variant) = language_variants
            .get(legacy_language)
            .filter(|variant| !variant.trim().is_empty())
        {
            output.insert("zh".to_string(), variant.clone());
        }
    }

    output
}

fn default_dictation_hotkey_from_legacy(
    hotkey: &HotkeyBinding,
    custom_combo_hotkey: &Option<ComboBinding>,
) -> Result<ShortcutBinding, String> {
    if hotkey.trigger == HotkeyTrigger::Custom {
        if let Some(combo) = custom_combo_hotkey {
            return Ok(ShortcutBinding {
                primary: combo.primary.clone(),
                modifiers: combo.modifiers.clone(),
            });
        }
        return Err(
            "hotkey.trigger is custom but dictationHotkey/customComboHotkey is missing".into(),
        );
    }
    Ok(crate::shortcut_binding::binding_from_legacy_trigger(
        hotkey.trigger,
    ))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct UserPreferences {
    pub hotkey: HotkeyBinding,
    pub dictation_hotkey: ShortcutBinding,
    pub default_mode: PolishMode,
    pub enabled_modes: Vec<PolishMode>,
    #[serde(default = "default_active_style_pack_id")]
    pub active_style_pack_id: String,
    #[serde(default)]
    pub style_system_prompts: StyleSystemPrompts,
    #[serde(default)]
    pub custom_style_prompts: CustomStylePrompts,
    pub launch_at_login: bool,

    #[serde(default = "super::default_true")]
    pub mute_during_recording: bool,

    #[serde(default = "super::default_true")]
    pub audio_cue_on_record: bool,

    #[serde(default)]
    pub microphone_device_name: String,
    pub active_asr_provider: String,
    pub active_llm_provider: String,

    #[serde(default)]
    pub llm_thinking_enabled: bool,

    #[serde(default)]
    pub paste_shortcut: PasteShortcut,

    #[serde(default = "super::default_true")]
    pub allow_non_tsf_insertion_fallback: bool,

    #[serde(default)]
    pub translation_target_language: String,

    #[serde(default)]
    pub output_language_variants: HashMap<String, String>,

    #[serde(default = "default_qa_hotkey")]
    pub qa_hotkey: ShortcutBinding,

    #[serde(default)]
    pub qa_save_history: bool,

    #[serde(default)]
    pub custom_combo_hotkey: Option<ComboBinding>,
    #[serde(default = "default_translation_hotkey")]
    pub translation_hotkey: ShortcutBinding,

    #[serde(default = "default_history_retention_days")]
    pub history_retention_days: u32,

    #[serde(default = "default_polish_context_window_minutes")]
    pub polish_context_window_minutes: u32,

    #[serde(default)]
    pub start_minimized: bool,

    #[serde(default = "super::default_true")]
    pub streaming_insert: bool,

    #[serde(default)]
    pub streaming_insert_default_migrated: bool,

    #[serde(default = "super::default_true")]
    pub streaming_insert_save_clipboard: bool,

    #[serde(default)]
    pub history_max_entries: Option<u32>,

    #[serde(default)]
    pub record_audio_for_debug: bool,

    #[serde(default)]
    pub audio_recording_max_entries: Option<u32>,
}

/// A confirmed in-process state. The revision orders command acknowledgements
/// against query responses; it is never part of preferences.json.
#[derive(Debug, Clone, Serialize)]
pub struct PreferencesSnapshot {
    pub prefs: UserPreferences,
    pub revision: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct UserPreferencesWire {
    hotkey: HotkeyBinding,
    dictation_hotkey: Option<ShortcutBinding>,
    default_mode: PolishMode,
    enabled_modes: Vec<PolishMode>,
    #[serde(default)]
    active_style_pack_id: Option<String>,
    #[serde(default)]
    style_system_prompts: StyleSystemPrompts,
    #[serde(default)]
    custom_style_prompts: CustomStylePrompts,
    launch_at_login: bool,
    #[serde(default = "super::default_true")]
    mute_during_recording: bool,
    #[serde(default = "super::default_true")]
    audio_cue_on_record: bool,
    #[serde(default)]
    microphone_device_name: String,
    active_asr_provider: String,
    active_llm_provider: String,
    #[serde(default)]
    llm_thinking_enabled: bool,
    #[serde(default)]
    paste_shortcut: PasteShortcut,
    allow_non_tsf_insertion_fallback: bool,
    working_languages: Vec<String>,
    translation_target_language: String,
    #[serde(default = "legacy_default_language_variants")]
    language_variants: HashMap<String, String>,
    #[serde(default)]
    output_language_variants: Option<HashMap<String, String>>,
    #[serde(default = "default_qa_hotkey")]
    qa_hotkey: ShortcutBinding,
    qa_save_history: bool,
    custom_combo_hotkey: Option<ComboBinding>,
    translation_hotkey: Option<ShortcutBinding>,
    #[serde(default = "default_history_retention_days")]
    history_retention_days: u32,
    #[serde(default = "default_polish_context_window_minutes")]
    polish_context_window_minutes: u32,
    #[serde(default)]
    start_minimized: bool,
    #[serde(default = "super::default_true")]
    streaming_insert: bool,
    #[serde(default)]
    streaming_insert_default_migrated: bool,
    #[serde(default = "super::default_true")]
    streaming_insert_save_clipboard: bool,
    #[serde(default)]
    history_max_entries: Option<u32>,
    #[serde(default)]
    record_audio_for_debug: bool,
    #[serde(default)]
    audio_recording_max_entries: Option<u32>,
}

impl Default for UserPreferencesWire {
    fn default() -> Self {
        let prefs = UserPreferences::default();
        Self {
            hotkey: prefs.hotkey,
            dictation_hotkey: None,
            default_mode: prefs.default_mode,
            enabled_modes: prefs.enabled_modes,
            active_style_pack_id: Some(prefs.active_style_pack_id),
            style_system_prompts: prefs.style_system_prompts,
            custom_style_prompts: prefs.custom_style_prompts,
            launch_at_login: prefs.launch_at_login,
            mute_during_recording: prefs.mute_during_recording,
            audio_cue_on_record: prefs.audio_cue_on_record,
            microphone_device_name: prefs.microphone_device_name,
            active_asr_provider: prefs.active_asr_provider,
            active_llm_provider: prefs.active_llm_provider,
            llm_thinking_enabled: prefs.llm_thinking_enabled,
            paste_shortcut: prefs.paste_shortcut,
            allow_non_tsf_insertion_fallback: prefs.allow_non_tsf_insertion_fallback,
            working_languages: legacy_default_working_languages(),
            translation_target_language: prefs.translation_target_language,
            language_variants: legacy_default_language_variants(),
            output_language_variants: None,
            qa_hotkey: prefs.qa_hotkey,
            qa_save_history: prefs.qa_save_history,
            custom_combo_hotkey: prefs.custom_combo_hotkey,
            translation_hotkey: None,
            history_retention_days: prefs.history_retention_days,
            polish_context_window_minutes: prefs.polish_context_window_minutes,
            start_minimized: prefs.start_minimized,
            streaming_insert: prefs.streaming_insert,
            streaming_insert_default_migrated: prefs.streaming_insert_default_migrated,
            streaming_insert_save_clipboard: prefs.streaming_insert_save_clipboard,
            history_max_entries: prefs.history_max_entries,
            record_audio_for_debug: prefs.record_audio_for_debug,
            audio_recording_max_entries: prefs.audio_recording_max_entries,
        }
    }
}

impl<'de> Deserialize<'de> for UserPreferences {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let wire = UserPreferencesWire::deserialize(deserializer)?;
        let dictation_hotkey = match wire.dictation_hotkey {
            Some(binding) => binding,
            None => default_dictation_hotkey_from_legacy(&wire.hotkey, &wire.custom_combo_hotkey)
                .map_err(serde::de::Error::custom)?,
        };
        let streaming_insert_default_migrated = wire.streaming_insert_default_migrated;
        let streaming_insert = if streaming_insert_default_migrated {
            wire.streaming_insert
        } else {
            true
        };
        let mut legacy_language_variants = legacy_default_language_variants();
        legacy_language_variants.extend(wire.language_variants);
        let output_language_variants = wire.output_language_variants.unwrap_or_else(|| {
            migrate_legacy_output_language_variants(
                &wire.working_languages,
                &legacy_language_variants,
            )
        });

        Ok(Self {
            hotkey: wire.hotkey,
            dictation_hotkey,
            default_mode: wire.default_mode,
            enabled_modes: wire.enabled_modes,
            active_style_pack_id: wire
                .active_style_pack_id
                .filter(|id| !id.trim().is_empty())
                .unwrap_or_else(|| builtin_style_pack_id(wire.default_mode).to_string()),
            style_system_prompts: wire
                .style_system_prompts
                .with_legacy_custom_prompts(&wire.custom_style_prompts),
            custom_style_prompts: wire.custom_style_prompts,
            launch_at_login: wire.launch_at_login,
            mute_during_recording: wire.mute_during_recording,
            audio_cue_on_record: wire.audio_cue_on_record,
            microphone_device_name: wire.microphone_device_name,
            active_asr_provider: wire.active_asr_provider,
            active_llm_provider: wire.active_llm_provider,
            llm_thinking_enabled: wire.llm_thinking_enabled,
            paste_shortcut: wire.paste_shortcut,
            allow_non_tsf_insertion_fallback: wire.allow_non_tsf_insertion_fallback,
            translation_target_language: wire.translation_target_language,
            output_language_variants,
            qa_hotkey: wire.qa_hotkey,
            qa_save_history: wire.qa_save_history,
            custom_combo_hotkey: wire.custom_combo_hotkey,
            translation_hotkey: wire
                .translation_hotkey
                .unwrap_or_else(default_translation_hotkey),
            history_retention_days: wire.history_retention_days,
            polish_context_window_minutes: wire.polish_context_window_minutes,
            start_minimized: wire.start_minimized,
            streaming_insert,
            streaming_insert_default_migrated: true,
            streaming_insert_save_clipboard: wire.streaming_insert_save_clipboard,
            history_max_entries: wire.history_max_entries,
            record_audio_for_debug: wire.record_audio_for_debug,
            audio_recording_max_entries: wire.audio_recording_max_entries,
        })
    }
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            hotkey: HotkeyBinding::default(),
            dictation_hotkey: default_dictation_hotkey_from_legacy(
                &HotkeyBinding::default(),
                &None,
            )
            .expect("default legacy hotkey is not custom"),
            default_mode: PolishMode::Structured,
            enabled_modes: vec![
                PolishMode::Raw,
                PolishMode::Light,
                PolishMode::Structured,
                PolishMode::Formal,
            ],
            active_style_pack_id: default_active_style_pack_id(),
            style_system_prompts: StyleSystemPrompts::default(),
            custom_style_prompts: CustomStylePrompts::default(),
            launch_at_login: false,
            mute_during_recording: true,
            audio_cue_on_record: true,
            microphone_device_name: String::new(),
            active_asr_provider: default_active_asr_provider(),
            active_llm_provider: "ark".into(),
            llm_thinking_enabled: false,
            paste_shortcut: PasteShortcut::default(),
            allow_non_tsf_insertion_fallback: true,
            translation_target_language: "English".into(),
            output_language_variants: HashMap::new(),
            qa_hotkey: default_qa_hotkey(),
            qa_save_history: false,
            custom_combo_hotkey: None,
            translation_hotkey: default_translation_hotkey(),
            history_retention_days: default_history_retention_days(),
            polish_context_window_minutes: default_polish_context_window_minutes(),
            start_minimized: false,
            streaming_insert: true,
            streaming_insert_default_migrated: true,
            streaming_insert_save_clipboard: true,
            history_max_entries: None,
            record_audio_for_debug: false,
            audio_recording_max_entries: Some(200),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::insert::PasteShortcut;
    use super::super::polish::PolishMode;
    use super::super::style_pack::BUILTIN_STYLE_PACK_STRUCTURED_ID;
    use super::super::style_prompts::CustomStylePrompts;
    use super::*;

    #[test]
    fn non_tsf_insertion_fallback_defaults_to_enabled() {
        let prefs = UserPreferences::default();

        assert!(prefs.allow_non_tsf_insertion_fallback);
    }

    #[test]
    fn missing_non_tsf_insertion_fallback_pref_defaults_to_enabled() {
        let prefs: UserPreferences = serde_json::from_str("{}").unwrap();

        assert!(prefs.allow_non_tsf_insertion_fallback);
    }

    #[test]
    fn new_preferences_leave_output_language_conventions_on_auto() {
        let prefs = UserPreferences::default();

        assert!(prefs.output_language_variants.is_empty());
    }

    #[test]
    fn legacy_language_preferences_migrate_to_conditional_output_variants() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "workingLanguages": ["English", "简体中文", "Español"],
                "languageVariants": {
                    "English": "en-GB",
                    "简体中文": "zh-Hans-CN",
                    "Español": "es-MX"
                }
            }"#,
        )
        .unwrap();

        assert_eq!(
            prefs.output_language_variants,
            HashMap::from([
                ("en".to_string(), "en-GB".to_string()),
                ("zh".to_string(), "zh-Hans-CN".to_string()),
                ("es".to_string(), "es-MX".to_string()),
            ])
        );
    }

    #[test]
    fn explicit_auto_output_conventions_override_legacy_preferences() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "workingLanguages": ["English", "简体中文"],
                "languageVariants": {"English": "en-GB"},
                "outputLanguageVariants": {}
            }"#,
        )
        .unwrap();

        assert!(prefs.output_language_variants.is_empty());
    }

    #[test]
    fn output_language_conventions_round_trip() {
        let prefs = UserPreferences {
            output_language_variants: HashMap::from([
                ("en".to_string(), "en-AU".to_string()),
                ("zh".to_string(), "zh-Hant-HK".to_string()),
            ]),
            ..Default::default()
        };

        let restored: UserPreferences =
            serde_json::from_str(&serde_json::to_string(&prefs).unwrap()).unwrap();

        assert_eq!(
            restored.output_language_variants,
            prefs.output_language_variants
        );
    }

    #[test]
    fn legacy_dual_chinese_selection_migrates_to_auto_script() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "workingLanguages": ["简体中文", "繁体中文"],
                "languageVariants": {
                    "简体中文": "zh-Hans-CN",
                    "繁体中文": "zh-Hant-HK"
                }
            }"#,
        )
        .unwrap();

        assert!(!prefs.output_language_variants.contains_key("zh"));
    }

    #[test]
    fn legacy_traditional_chinese_selection_preserves_regional_variant() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "workingLanguages": ["繁体中文"],
                "languageVariants": {"繁体中文": "zh-Hant-HK"}
            }"#,
        )
        .unwrap();

        assert_eq!(
            prefs.output_language_variants.get("zh").map(String::as_str),
            Some("zh-Hant-HK")
        );
    }

    #[test]
    fn preferences_without_new_or_legacy_fields_preserve_legacy_defaults() {
        let prefs: UserPreferences = serde_json::from_str("{}").unwrap();

        assert_eq!(
            prefs.output_language_variants,
            HashMap::from([
                ("en".to_string(), "en-US".to_string()),
                ("zh".to_string(), "zh-Hans-CN".to_string()),
            ])
        );
    }

    #[test]
    fn legacy_languages_without_output_variants_migrate_to_auto() {
        let prefs: UserPreferences =
            serde_json::from_str(r#"{"workingLanguages": ["日本語"]}"#).unwrap();

        assert!(prefs.output_language_variants.is_empty());
    }

    #[test]
    fn preferences_serialize_only_the_new_output_language_field() {
        let value = serde_json::to_value(UserPreferences::default()).unwrap();

        assert_eq!(value["outputLanguageVariants"], serde_json::json!({}));
        assert!(value.get("workingLanguages").is_none());
        assert!(value.get("languageVariants").is_none());
    }

    #[test]
    fn missing_audio_cue_on_record_pref_defaults_to_enabled() {
        let prefs: UserPreferences = serde_json::from_str("{}").unwrap();

        assert!(prefs.audio_cue_on_record);
    }

    #[test]
    fn mute_during_recording_defaults_to_enabled() {
        let prefs = UserPreferences::default();

        assert!(prefs.mute_during_recording);
    }

    #[test]
    fn missing_mute_during_recording_pref_defaults_to_enabled() {
        let prefs: UserPreferences = serde_json::from_str("{}").unwrap();

        assert!(prefs.mute_during_recording);
    }

    #[test]
    fn mute_during_recording_pref_round_trips_explicit_false() {
        let disabled = UserPreferences {
            mute_during_recording: false,
            ..Default::default()
        };
        let json = serde_json::to_string(&disabled).unwrap();
        assert!(
            json.contains("\"muteDuringRecording\":false"),
            "serialization should output camelCase fields, actual: {json}"
        );

        let restored: UserPreferences = serde_json::from_str(&json).unwrap();
        assert!(!restored.mute_during_recording);
    }

    #[test]
    fn audio_cue_on_record_pref_round_trips_explicit_false() {
        let disabled = UserPreferences {
            audio_cue_on_record: false,
            ..Default::default()
        };
        let json = serde_json::to_string(&disabled).unwrap();
        assert!(
            json.contains("\"audioCueOnRecord\":false"),
            "serialization should output camelCase fields, actual: {json}"
        );

        let restored: UserPreferences = serde_json::from_str(&json).unwrap();
        assert!(!restored.audio_cue_on_record);
    }

    #[test]
    fn missing_custom_style_prompts_defaults_to_empty() {
        let prefs: UserPreferences = serde_json::from_str("{}").unwrap();

        assert_eq!(prefs.custom_style_prompts, CustomStylePrompts::default());
        assert!(!prefs.custom_style_prompts.has_for_mode(PolishMode::Raw));
    }

    #[test]
    fn custom_style_prompts_round_trip_explicit_values() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "customStylePrompts": {
                    "raw": "保留我的口头禅",
                    "light": "更像微信消息",
                    "structured": "按项目符号整理",
                    "formal": "像正式周报"
                }
            }"#,
        )
        .unwrap();

        assert_eq!(prefs.custom_style_prompts.raw, "保留我的口头禅");
        assert_eq!(prefs.custom_style_prompts.light, "更像微信消息");
        assert_eq!(prefs.custom_style_prompts.structured, "按项目符号整理");
        assert_eq!(prefs.custom_style_prompts.formal, "像正式周报");
        assert!(prefs.custom_style_prompts.has_for_mode(PolishMode::Formal));
    }

    #[test]
    fn missing_active_style_pack_id_uses_legacy_default_mode() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "defaultMode": "structured"
            }"#,
        )
        .unwrap();

        assert_eq!(prefs.default_mode, PolishMode::Structured);
        assert_eq!(prefs.active_style_pack_id, BUILTIN_STYLE_PACK_STRUCTURED_ID);
    }

    #[test]
    fn explicit_active_style_pack_id_is_preserved() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "defaultMode": "formal",
                "activeStylePackId": "custom.meeting"
            }"#,
        )
        .unwrap();

        assert_eq!(prefs.default_mode, PolishMode::Formal);
        assert_eq!(prefs.active_style_pack_id, "custom.meeting");
    }

    #[test]
    fn paste_shortcut_defaults_to_ctrl_v() {
        let prefs = UserPreferences::default();
        assert_eq!(prefs.paste_shortcut, PasteShortcut::CtrlV);

        let from_empty: UserPreferences = serde_json::from_str("{}").unwrap();
        assert_eq!(from_empty.paste_shortcut, PasteShortcut::CtrlV);
    }

    #[test]
    fn streaming_insert_defaults_to_enabled_for_missing_or_legacy_unmigrated_pref() {
        let prefs = UserPreferences::default();
        assert!(prefs.streaming_insert);
        assert!(prefs.streaming_insert_default_migrated);
        assert!(prefs.streaming_insert_save_clipboard);

        let from_empty: UserPreferences = serde_json::from_str("{}").unwrap();
        assert!(from_empty.streaming_insert);
        assert!(from_empty.streaming_insert_default_migrated);
        assert!(from_empty.streaming_insert_save_clipboard);

        let from_legacy_false: UserPreferences = serde_json::from_str(
            r#"{
                "streamingInsert": false,
                "streamingInsertSaveClipboard": true
            }"#,
        )
        .unwrap();
        assert!(from_legacy_false.streaming_insert);
        assert!(from_legacy_false.streaming_insert_default_migrated);
    }

    #[test]
    fn streaming_insert_preserves_explicit_disabled_value() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "streamingInsert": false,
                "streamingInsertDefaultMigrated": true,
                "streamingInsertSaveClipboard": false
            }"#,
        )
        .unwrap();

        assert!(!prefs.streaming_insert);
        assert!(prefs.streaming_insert_default_migrated);
        assert!(!prefs.streaming_insert_save_clipboard);
    }

    #[test]
    fn paste_shortcut_round_trips_explicit_values() {
        for (raw, expected) in [
            ("ctrlV", PasteShortcut::CtrlV),
            ("ctrlShiftV", PasteShortcut::CtrlShiftV),
        ] {
            let json = format!(r#"{{ "pasteShortcut": "{raw}" }}"#);
            let prefs: UserPreferences = serde_json::from_str(&json).unwrap();
            assert_eq!(prefs.paste_shortcut, expected, "raw={raw}");
        }
    }

    #[test]
    fn legacy_custom_hotkey_without_custom_binding_is_rejected() {
        let result = serde_json::from_str::<UserPreferences>(
            r#"{
                "hotkey": { "trigger": "custom", "mode": "toggle" }
            }"#,
        );

        assert!(result.is_err());
    }

    #[test]
    fn legacy_custom_hotkey_uses_custom_combo_binding() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "hotkey": { "trigger": "custom", "mode": "toggle" },
                "customComboHotkey": { "primary": "D", "modifiers": ["cmd", "shift"] }
            }"#,
        )
        .unwrap();

        assert_eq!(prefs.dictation_hotkey.primary, "D");
        assert_eq!(prefs.dictation_hotkey.modifiers, vec!["cmd", "shift"]);
    }

    #[test]
    fn custom_hotkey_with_dictation_hotkey_preserves_dictation_binding() {
        let prefs: UserPreferences = serde_json::from_str(
            r#"{
                "hotkey": { "trigger": "custom", "mode": "toggle" },
                "dictationHotkey": { "primary": "Space", "modifiers": ["ctrl"] }
            }"#,
        )
        .unwrap();

        assert_eq!(prefs.dictation_hotkey.primary, "Space");
        assert_eq!(prefs.dictation_hotkey.modifiers, vec!["ctrl"]);
    }
}
