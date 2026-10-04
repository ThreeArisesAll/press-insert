import { describe, expect, it } from "vitest";
import { mockSettings } from "../api/_mocks";
import { applyPreferencesPatch } from "../utils/preferencesPatch";

describe("preference edit drafts", () => {
  it("changes only the edited field and preserves independent preferences", () => {
    const current = { ...mockSettings, microphoneDeviceName: "tray-microphone" };
    const next = applyPreferencesPatch(current, { activeLlmProvider: "openai" });
    expect(next.microphoneDeviceName).toBe("tray-microphone");
    expect(next.activeLlmProvider).toBe("openai");
    expect(current.activeLlmProvider).toBe(mockSettings.activeLlmProvider);
  });

  it("keeps absent limits and clears an explicitly null limit", () => {
    const current = { ...mockSettings, historyMaxEntries: 12, audioRecordingMaxEntries: 20 };
    const next = applyPreferencesPatch(current, { historyMaxEntries: null });
    expect(next.historyMaxEntries).toBeNull();
    expect(next.audioRecordingMaxEntries).toBe(20);
  });

  it("updates one language family without replacing the map or mutating accepted state", () => {
    const current = { ...mockSettings, outputLanguageVariants: { en: "en-GB", zh: "zh-Hant-TW" } };
    const next = applyPreferencesPatch(current, { outputLanguageVariants: { en: null, fr: "fr-FR" } });
    expect(next.outputLanguageVariants).toEqual({ zh: "zh-Hant-TW", fr: "fr-FR" });
    expect(current.outputLanguageVariants).toEqual({ en: "en-GB", zh: "zh-Hant-TW" });
  });

  it("edits dictation mode without changing the binding", () => {
    const next = applyPreferencesPatch(mockSettings, { dictationHotkeyMode: "hold" });
    expect(next.dictationHotkeyMode).toBe("hold");
    expect(next.dictationHotkey).toEqual(mockSettings.dictationHotkey);
  });
});
