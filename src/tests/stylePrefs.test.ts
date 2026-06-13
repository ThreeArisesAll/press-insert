import { describe, it, expect } from "vitest";
import {
  applyStylePreferencesNotification,
  isStyleMasterEnabled,
  rollbackDefaultAndEnabledChange,
  persistStylePreferenceChange,
  rollbackStyleEnabledChange,
  rollbackWholeStylePreferences,
  styleDefaultModePreferences,
  styleMasterFallbackModes,
  styleMasterOffPreferences,
} from "../lib/stylePrefs";
import type { UserPreferences } from "../lib/types";

const previousPrefs: UserPreferences = {
  hotkey: { trigger: "rightOption", mode: "toggle" },
  dictationHotkey: { primary: "RightOption", modifiers: [] },
  defaultMode: "light",
  enabledModes: ["raw", "light", "structured"],
  activeStylePackId: "",
  styleSystemPrompts: {
    raw: "raw system prompt",
    light: "light system prompt",
    structured: "structured system prompt",
    formal: "formal system prompt",
  },
  customStylePrompts: { raw: "", light: "", structured: "", formal: "" },
  launchAtLogin: false,
  showCapsule: true,
  muteDuringRecording: false,
  audioCueOnRecord: true,
  microphoneDeviceName: "",
  activeAsrProvider: "volcengine",
  activeLlmProvider: "ark",
  llmThinkingEnabled: false,
  restoreClipboardAfterPaste: true,
  pasteShortcut: "ctrlV",
  allowNonTsfInsertionFallback: true,
  workingLanguages: ["简体中文"],
  translationTargetLanguage: "",
  chineseScriptPreference: "auto",
  outputLanguagePreference: "auto",
  qaHotkey: null,
  qaSaveHistory: false,
  customComboHotkey: null,
  translationHotkey: { primary: "Shift", modifiers: [] },
  switchStyleHotkey: { primary: "S", modifiers: ["alt"] },
  openAppHotkey: { primary: "O", modifiers: ["alt"] },
  codingAgentEnabled: false,
  codingAgentProvider: "claude-code-cli",
  codingAgentModel: null,
  codingAgentPermissionMode: "acceptEdits",
  codingAgentWorkdir: null,
  codingAgentVoiceHotkey: { primary: "LeftControl", modifiers: [] },
  codingAgentPanelHotkey: { primary: "Enter", modifiers: ["cmd", "shift"] },
  codingAgentQuickHotkey: null,
  localAsrActiveModel: "",
  localAsrMirror: "huggingface",
  localAsrKeepLoadedSecs: 300,
  foundryLocalAsrModel: "",
  foundryLocalRuntimeSource: "auto",
  foundryLocalAsrLanguageHint: "",
  foundryLocalAsrKeepLoadedSecs: 300,
  sherpaOnnxModel: "sense-voice-small-zh",
  sherpaOnnxLanguageHint: "",
  sherpaOnnxKeepLoadedSecs: 300,
  historyRetentionDays: 7,
  polishContextWindowMinutes: 5,
  startMinimized: false,
  updateChannel: "stable",
  streamingInsert: true,
  streamingInsertDefaultMigrated: true,
  streamingInsertSaveClipboard: true,
  autoUpdateCheck: true,
  historyMaxEntries: null,
  recordAudioForDebug: false,
  audioRecordingMaxEntries: null,
  marketplaceBaseUrl: "",
  marketplaceDevLogin: "",
};

const nextPrefs: UserPreferences = { ...previousPrefs, enabledModes: [] };

describe("stylePrefs", () => {
  it("persistStylePreferenceChange rolls back on save failure", async () => {
    const states: UserPreferences[] = [];
    const errors: string[] = [];
    let firstCurrentPrefs: UserPreferences | null = previousPrefs;
    const saved = await persistStylePreferenceChange(
      nextPrefs,
      async () => {
        throw "disk full";
      },
      (update) => {
        firstCurrentPrefs = typeof update === "function" ? update(firstCurrentPrefs!) : update;
        if (firstCurrentPrefs) states.push(firstCurrentPrefs);
      },
      (message) => errors.push(message),
      rollbackWholeStylePreferences(previousPrefs, nextPrefs),
    );

    expect(saved).toBe(false);
    expect(states.length).toBe(2);
    expect(states[0]).toBe(nextPrefs);
    expect(states[1].enabledModes.join(",")).toBe(previousPrefs.enabledModes.join(","));
    expect(errors[0]).toBe("disk full");
  });

  it("persistStylePreferenceChange rolls back only the affected mode on overlap failure", async () => {
    let currentPrefs: UserPreferences | null = previousPrefs;
    const disableLightPrefs: UserPreferences = { ...previousPrefs, enabledModes: ["raw", "structured"] };
    const disableStructuredAfterLightPrefs: UserPreferences = { ...previousPrefs, enabledModes: ["raw"] };
    const overlapSaved = await persistStylePreferenceChange(
      disableLightPrefs,
      async () => {
        currentPrefs = disableStructuredAfterLightPrefs;
        throw "slow failure";
      },
      (update) => {
        currentPrefs = typeof update === "function" ? update(currentPrefs!) : update;
      },
      () => undefined,
      rollbackStyleEnabledChange("light", previousPrefs, disableLightPrefs),
    );

    expect(overlapSaved).toBe(false);
    expect(currentPrefs?.enabledModes.includes("light")).toBe(true);
    expect(currentPrefs?.enabledModes.includes("structured")).toBe(false);
  });

  it("applyStylePreferencesNotification replaces stale style page prefs", () => {
    const notifiedPrefs: UserPreferences = { ...previousPrefs, defaultMode: "formal", enabledModes: ["raw", "formal"] };
    const syncedPrefs = applyStylePreferencesNotification(previousPrefs, notifiedPrefs);
    expect(syncedPrefs).toBe(notifiedPrefs);
  });

  describe("master toggle", () => {
    it("styleMasterOffPreferences persists raw and current default", () => {
      const masterOffPrefs = styleMasterOffPreferences(previousPrefs);
      expect(masterOffPrefs.enabledModes.join(",")).toBe("raw,light");
    });

    it("styleMasterFallbackModes preserves raw and current default", () => {
      const masterFallback = styleMasterFallbackModes("light");
      expect(masterFallback.join(",")).toBe("raw,light");
    });

    it("isStyleMasterEnabled returns false when only raw and default remain", () => {
      const masterFallback = styleMasterFallbackModes("light");
      expect(isStyleMasterEnabled({ ...previousPrefs, enabledModes: masterFallback })).toBe(false);
    });

    it("isStyleMasterEnabled returns true when extra styles remain", () => {
      expect(isStyleMasterEnabled(previousPrefs)).toBe(true);
    });

    it("styleMasterFallbackModes does not duplicate raw when raw is default", () => {
      const rawFallback = styleMasterFallbackModes("raw");
      expect(rawFallback.join(",")).toBe("raw");
    });
  });

  describe("default mode change while master off", () => {
    it("refreshes fallback modes and keeps master off", () => {
      const defaultAfterMasterOff = styleDefaultModePreferences(
        { ...previousPrefs, enabledModes: ["raw", "light"] },
        "formal",
      );
      expect(defaultAfterMasterOff.defaultMode).toBe("formal");
      expect(defaultAfterMasterOff.enabledModes.join(",")).toBe("raw,formal");
      expect(isStyleMasterEnabled(defaultAfterMasterOff)).toBe(false);
    });

    it("rollbackDefaultAndEnabledChange rolls back both default and modes", () => {
      const defaultAfterMasterOff = styleDefaultModePreferences(
        { ...previousPrefs, enabledModes: ["raw", "light"] },
        "formal",
      );
      let rolledBackDefaultAndEnabled: UserPreferences | null = defaultAfterMasterOff;
      const rollbackDefaultAndEnabled = rollbackDefaultAndEnabledChange(
        { ...previousPrefs, enabledModes: ["raw", "light"] },
        defaultAfterMasterOff,
      );
      rolledBackDefaultAndEnabled = rollbackDefaultAndEnabled(rolledBackDefaultAndEnabled);
      expect(rolledBackDefaultAndEnabled?.defaultMode).toBe("light");
      expect(rolledBackDefaultAndEnabled?.enabledModes.join(",")).toBe("raw,light");
    });
  });
});
