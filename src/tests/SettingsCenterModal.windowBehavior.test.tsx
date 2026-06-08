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

vi.mock("../hooks/useAppNotice", () => ({
  useAppNotice: () => vi.fn(),
}));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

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
