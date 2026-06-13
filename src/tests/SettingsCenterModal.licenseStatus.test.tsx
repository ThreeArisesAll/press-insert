import React from "react";
import { render, screen, fireEvent } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsCenterModal } from "../components/modals/SettingsCenterModal";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { t } from "./i18n-test-utils";

const mockedSetSoundEnabled = vi.fn();
let mockSoundEnabled = true;

vi.mock("../store", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useTheme: () => "system",
    useWindowBehavior: () => "normal",
    useIsPro: () => false,
    useAutoAppendComboSpace: () => true,
    useContentItemTooltipEnabled: () => true,
    useSoundEnabled: () => mockSoundEnabled,
    useUIActions: () => ({
      setTheme: vi.fn(),
      setWindowBehavior: vi.fn(),
      setAutoAppendComboSpace: vi.fn(),
      setContentItemTooltipEnabled: vi.fn(),
      setSoundEnabled: mockedSetSoundEnabled,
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

describe("SettingsCenterModal license status action", () => {
  beforeEach(() => {
    mockSoundEnabled = true;
    mockedSetSoundEnabled.mockClear();
  });

  it("keeps the Activate Pro button wide enough to avoid wrapped text", () => {
    render(<SettingsCenterModal {...baseProps()} />);

    const activateButton = screen.getByRole("button", { name: /activate pro/i });

    expect(activateButton).toHaveClass("min-w-[128px]");
    expect(activateButton).toHaveClass("shrink-0");
    expect(activateButton).toHaveClass("whitespace-nowrap");
    expect(activateButton).toHaveClass("leading-none");
  });

  it("renders the sound effects toggle switch reflecting the current state", () => {
    const props = baseProps();
    render(<SettingsCenterModal {...props} />);

    const switchElement = screen.getByRole("switch", { name: "Sound Effects" });
    expect(switchElement).toBeInTheDocument();
    expect(switchElement).toHaveAttribute("aria-checked", "true");

    expect(screen.getByText(t("settings.soundEffectsDesc"))).toBeInTheDocument();
  });

  it("calls setSoundEnabled when the sound effects switch is clicked", () => {
    const props = baseProps();
    render(<SettingsCenterModal {...props} />);

    fireEvent.click(screen.getByRole("switch", { name: "Sound Effects" }));

    expect(mockedSetSoundEnabled).toHaveBeenCalledTimes(1);
  });

  it("reflects the disabled state when soundEnabled is false", () => {
    mockSoundEnabled = false;
    const props = baseProps();
    render(<SettingsCenterModal {...props} />);

    expect(screen.getByRole("switch", { name: "Sound Effects" })).toHaveAttribute("aria-checked", "false");
  });
});
