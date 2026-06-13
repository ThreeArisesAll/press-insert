import React from "react";
import { render, screen } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsCenterModal } from "../components/modals/SettingsCenterModal";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

vi.mock("../store", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useTheme: () => "system",
    useWindowBehavior: () => "normal",
    useIsPro: () => false,
    useAutoAppendComboSpace: () => true,
    useContentItemTooltipEnabled: () => true,
    useSoundEnabled: () => true,
    useUIActions: () => ({
      setTheme: vi.fn(),
      setWindowBehavior: vi.fn(),
      setAutoAppendComboSpace: vi.fn(),
      setContentItemTooltipEnabled: vi.fn(),
      setSoundEnabled: vi.fn(),
    }),
  };
});

vi.mock("../hooks/useDesktopSettings", () => ({
  useDesktopSettings: () => ({
    launchAtStartupEnabled: false,
    isLaunchAtStartupAvailable: true,
    handleLaunchAtStartupToggle: vi.fn(),
    pasteHotkeyMode: "ctrl-v",
    handlePasteHotkeyModeChange: vi.fn(),
  }),
}));

vi.mock("../hooks/useAiEngineConfig", () => ({
  useAiEngineConfig: () => ({
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    handleAiEngineConfigChange: vi.fn(),
    handleValidateAiProvider: vi.fn().mockResolvedValue({ ok: true, latency_ms: 100, error: null }),
  }),
}));

vi.mock("../hooks/useAppNotice", () => ({ useAppNotice: () => vi.fn() }));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

vi.mock("../state/HotkeySettingsContext", () => ({
  useHotkeySettings: () => ({
    prefs: {
      hotkey: { trigger: "doubleClick", mode: "toggle" },
      dictationHotkey: { primary: "D", modifiers: ["cmd"] },
      defaultMode: "polite",
      enabledModes: ["polite", "casual"],
      activeStylePackId: "",
      styleSystemPrompts: {},
      customStylePrompts: {},
      launchAtLogin: false,
      showCapsule: true,
      muteDuringRecording: false,
      audioCueOnRecord: true,
      microphoneDeviceName: "",
      activeAsrProvider: "",
      activeLlmProvider: "",
      llmThinkingEnabled: false,
      restoreClipboardAfterPaste: true,
      pasteShortcut: "ctrlV",
      allowNonTsfInsertionFallback: false,
      workingLanguages: [],
      translationTargetLanguage: "",
      chineseScriptPreference: "auto",
      outputLanguagePreference: "auto",
      qaHotkey: null,
      qaSaveHistory: false,
      customComboHotkey: null,
      translationHotkey: { primary: "Shift", modifiers: [] },
      switchStyleHotkey: null,
      openAppHotkey: null,
      codingAgentEnabled: false,
      codingAgentProvider: "claude-code-cli",
      codingAgentModel: null,
      codingAgentPermissionMode: "default",
      codingAgentWorkdir: null,
      codingAgentVoiceHotkey: null,
      codingAgentPanelHotkey: null,
      codingAgentQuickHotkey: null,
      localAsrActiveModel: "",
      localAsrMirror: "huggingface",
      localAsrKeepLoadedSecs: 300,
      foundryLocalAsrModel: "",
      foundryLocalRuntimeSource: "github",
      foundryLocalAsrLanguageHint: "",
      foundryLocalAsrKeepLoadedSecs: 300,
      sherpaOnnxModel: "",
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
    },
    hotkey: { trigger: "doubleClick", mode: "toggle" },
    capability: {
      adapter: "macEventTap",
      availableTriggers: ["doubleClick"],
      requiresAccessibilityPermission: true,
      supportsModifierOnlyTrigger: true,
      supportsSideSpecificModifiers: true,
      explicitFallbackAvailable: false,
      statusHint: null,
    },
    loading: false,
    error: null,
    refresh: vi.fn(),
    updatePrefs: vi.fn(),
  }),
}));

vi.mock("../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    isTauri: false,
    listMicrophoneDevices: vi.fn().mockResolvedValue([]),
    setDictationHotkey: vi.fn(),
    setTranslationHotkey: vi.fn(),
    setQaHotkey: vi.fn(),
    setSwitchStyleHotkey: vi.fn(),
    setOpenAppHotkey: vi.fn(),
    startMicrophoneLevelMonitor: vi.fn(),
    stopMicrophoneLevelMonitor: vi.fn(),
    setShortcutRecordingActive: vi.fn(),
    validateShortcutBinding: vi.fn().mockResolvedValue({ ok: true }),
  };
});

vi.mock("../lib/audioCue", () => ({ playRecordStartCue: vi.fn() }));
vi.mock("../lib/hotkeyMigration", () => ({ isHotkeyModeMigrationNoticeActive: () => false }));

function baseProps() {
  return {
    isOpen: true,
    onClose: vi.fn(),
    onOpenImportExportWizard: vi.fn(),
    onOpenUserGuide: vi.fn(),
    onOpenLicenseManager: vi.fn(),
  };
}

describe("SettingsCenterModal window behavior — non-macOS", () => {
  it("renders three window behavior options", () => {
    render(<SettingsCenterModal {...baseProps()} />);

    expect(screen.getByRole("button", { name: "Normal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Minimize to Tray" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Always on Top" })).toBeInTheDocument();
  });

  it("renders window mode description that mentions minimize to tray", () => {
    render(<SettingsCenterModal {...baseProps()} />);

    expect(
      screen.getByText("Control how the main window behaves — normal window, minimize to tray, or always on top."),
    ).toBeInTheDocument();
  });
});

describe("SettingsCenterModal window behavior — macOS", () => {
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.stubGlobal("navigator", { ...originalNavigator, platform: "MacIntel" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders only two window behavior options on macOS", () => {
    render(<SettingsCenterModal {...baseProps()} />);

    expect(screen.getByRole("button", { name: "Normal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Always on Top" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Minimize to Tray" })).toBeNull();
  });
});
