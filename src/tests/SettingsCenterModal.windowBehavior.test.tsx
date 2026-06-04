import React from "react";
import { render, screen } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsCenterModal } from "../components/modals/SettingsCenterModal";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

function baseProps() {
  return {
    isOpen: true,
    onClose: vi.fn(),
    autoAppendComboSpace: true,
    onToggleAutoAppendComboSpace: vi.fn(),
    launchAtStartupEnabled: false,
    isLaunchAtStartupAvailable: true,
    onToggleLaunchAtStartup: vi.fn(),
    windowBehavior: "normal" as const,
    onWindowBehaviorChange: vi.fn(),
    pasteHotkeyMode: "ctrl-v" as const,
    onPasteHotkeyModeChange: vi.fn(),
    contentItemTooltipEnabled: true,
    onToggleContentItemTooltip: vi.fn(),
    soundEnabled: true,
    onToggleSoundEnabled: vi.fn(),
    theme: "system" as const,
    onThemeChange: vi.fn(),
    onOpenImportExportWizard: vi.fn(),
    onOpenUserGuide: vi.fn(),
    onOpenLicenseManager: vi.fn(),
    isPro: false,
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    onAiEngineConfigChange: vi.fn(),
    onValidateAiProvider: vi.fn().mockResolvedValue({ ok: true, latency_ms: 100, error: null }),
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
