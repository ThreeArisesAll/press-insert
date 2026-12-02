import { preferencesPatchUsesVoiceInput, rejectVoiceInput } from "../lib/voiceInputAvailability";
import { invokeOrMock } from "./_invoke";
import type { PreferencesPatch, PreferencesSnapshot, StyleSystemPrompts } from "../lib/types";
import { applyPreferencesPatch } from "../utils/preferencesPatch";
import {
  mockDefaultStyleSystemPrompts,
  mockPreferencesSnapshot,
  mockSettings,
  setMockSettings,
  syncMockSettingsFromStylePacks,
} from "./_mocks";

export function getSettings(): Promise<PreferencesSnapshot> {
  return invokeOrMock("get_settings", undefined, mockPreferencesSnapshot);
}

export function getDefaultStyleSystemPrompts(): Promise<StyleSystemPrompts> {
  return invokeOrMock("get_default_style_system_prompts", undefined, () => ({ ...mockDefaultStyleSystemPrompts }));
}

export function updateSettings(changes: PreferencesPatch): Promise<PreferencesSnapshot> {
  if (preferencesPatchUsesVoiceInput(changes)) return rejectVoiceInput();
  return invokeOrMock("update_settings", { changes }, () => {
    setMockSettings(applyPreferencesPatch(mockSettings, changes));
    syncMockSettingsFromStylePacks();
    return mockPreferencesSnapshot();
  });
}
