import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { SettingsCenterModal } from "../components/modals/SettingsCenterModal";
import { SETTINGS_SYNC_EVENT } from "../constants/settingsEvents";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

const { mockPlaySound } = vi.hoisted(() => ({ mockPlaySound: vi.fn() }));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: vi.fn().mockReturnValue(null) }));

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

const mockHandleAiEngineConfigChange = vi.fn();
vi.mock("../hooks/useAiEngineConfig", () => ({
  useAiEngineConfig: () => ({
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    handleAiEngineConfigChange: mockHandleAiEngineConfigChange,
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

function baseProps(overrides?: Record<string, unknown>) {
  return {
    isOpen: true,
    onClose: vi.fn(),
    onOpenImportExportWizard: vi.fn(),
    onOpenUserGuide: vi.fn(),
    onOpenLicenseManager: vi.fn(),
    ...overrides,
  };
}

describe("SettingsCenterModal sound", () => {
  beforeEach(() => {
    mockPlaySound.mockClear();
  });

  // ====================================================================
  // Close button → success sound
  // ====================================================================

  it("plays success-3.mp3 when Close button is clicked", () => {
    const props = baseProps();
    render(<SettingsCenterModal {...props} />);

    // The Close button in the footer
    const closeButtons = screen.getAllByText("Close");
    // Footer button is the last one rendered
    const footerCloseButton = closeButtons[closeButtons.length - 1];

    fireEvent.click(footerCloseButton);

    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledWith(expect.stringContaining("success-3.mp3"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(mockHandleAiEngineConfigChange).toHaveBeenCalledTimes(1);
  });

  // ====================================================================
  // Dismiss (Escape / X / overlay) → no success, draft saved
  // ====================================================================

  it("does NOT play success when Escape dismisses Settings modal", () => {
    // Escape triggers Radix → handleOpenChange (cancel) →
    // handleDismiss (save draft, no success).  Only cancel-1.mp3 is heard;
    // success-3.mp3 must not appear.
    mockHandleAiEngineConfigChange.mockClear();
    const onClose = vi.fn();

    render(<SettingsCenterModal {...baseProps()} onClose={onClose} />);

    fireEvent.keyDown(document, { key: "Escape" });

    const successCalls = mockPlaySound.mock.calls.filter(
      (call: [string]) => typeof call[0] === "string" && call[0].includes("success"),
    );
    expect(successCalls).toHaveLength(0);

    // handleDismiss still persists the draft
    expect(mockHandleAiEngineConfigChange).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("emits settings sync event on Escape dismiss", () => {
    const syncListener = vi.fn();
    window.addEventListener(SETTINGS_SYNC_EVENT, syncListener as EventListener);

    try {
      const props = baseProps();
      render(<SettingsCenterModal {...props} />);

      fireEvent.keyDown(document, { key: "Escape" });

      expect(syncListener).toHaveBeenCalled();
    } finally {
      window.removeEventListener(SETTINGS_SYNC_EVENT, syncListener as EventListener);
    }
  });

  it("emits settings sync event on Close button click", () => {
    const syncListener = vi.fn();
    window.addEventListener(SETTINGS_SYNC_EVENT, syncListener as EventListener);

    try {
      const props = baseProps();
      render(<SettingsCenterModal {...props} />);

      const closeButtons = screen.getAllByText("Close");
      fireEvent.click(closeButtons[closeButtons.length - 1]);

      expect(syncListener).toHaveBeenCalled();
    } finally {
      window.removeEventListener(SETTINGS_SYNC_EVENT, syncListener as EventListener);
    }
  });
});
