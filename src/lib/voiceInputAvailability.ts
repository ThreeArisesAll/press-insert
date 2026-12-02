import type { PreferencesPatch } from "./types";

/** Voice input is closed. UI explains this with `settings.voiceUnavailable`. */
export const VOICE_INPUT_AVAILABLE = false;

export const VOICE_INPUT_UNAVAILABLE_MESSAGE = "开发中";

/** Preference fields that configure dictation, QA, translation, or microphone capture. */
const VOICE_PREFERENCE_KEYS = [
  "dictationHotkeyMode",
  "dictationHotkey",
  "qaHotkey",
  "translationHotkey",
  "muteDuringRecording",
  "audioCueOnRecord",
  "microphoneDeviceName",
  "activeAsrProvider",
  "activeLlmProvider",
  "llmThinkingEnabled",
  "pasteShortcut",
  "allowNonTsfInsertionFallback",
  "translationTargetLanguage",
  "outputLanguageVariants",
  "qaSaveHistory",
  "historyRetentionDays",
  "polishContextWindowMinutes",
  "streamingInsert",
  "streamingInsertSaveClipboard",
  "historyMaxEntries",
  "recordAudioForDebug",
  "audioRecordingMaxEntries",
] as const satisfies readonly (keyof PreferencesPatch)[];

/** Native commands that record, transcribe, polish, or configure voice input. */
export const VOICE_INPUT_COMMANDS: ReadonlySet<string> = new Set([
  "stop_dictation",
  "cancel_dictation",
  "inject_hotkey_click_for_dev",
  "list_vocab",
  "add_vocab",
  "remove_vocab",
  "set_vocab_enabled",
  "list_correction_rules",
  "add_correction_rule",
  "remove_correction_rule",
  "set_correction_rule_enabled",
  "list_vocab_presets",
  "save_vocab_presets",
  "list_history",
  "delete_history_entry",
  "clear_history",
  "read_audio_recording",
  "validate_shortcut_binding",
  "set_shortcut_recording_active",
  "list_microphone_devices",
  "start_microphone_level_monitor",
  "stop_microphone_level_monitor",
  "check_microphone_permission",
  "request_microphone_permission",
  "validate_provider_credentials",
  "list_provider_models",
  "get_qa_hotkey_label",
  "qa_window_dismiss",
  "qa_window_pin",
  "get_default_style_system_prompts",
  "get_supported_language_variants",
  "get_credentials",
  "set_credential",
  "read_credential",
  "list_style_packs",
  "create_style_pack_from_template",
  "save_style_pack",
  "preview_style_pack_runtime",
  "set_active_style_pack",
  "set_style_pack_enabled",
  "reset_builtin_style_pack",
  "delete_style_pack",
  "import_style_pack_from_zip",
  "export_style_pack_to_zip",
  "set_default_polish_mode",
  "set_style_enabled",
]);

export function preferencesPatchUsesVoiceInput(changes: PreferencesPatch): boolean {
  return VOICE_PREFERENCE_KEYS.some((key) => changes[key] !== undefined);
}

export function rejectVoiceInput<T>(): Promise<T> {
  return Promise.reject(new Error(VOICE_INPUT_UNAVAILABLE_MESSAGE));
}
