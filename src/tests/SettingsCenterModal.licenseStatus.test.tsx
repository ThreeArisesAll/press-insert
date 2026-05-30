import React from "react";
import { render, screen, fireEvent } from "./testUtils";
import { describe, expect, it, vi } from "vitest";
import { SettingsCenterModal } from "../components/modals/SettingsCenterModal";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { t } from "./i18n-test-utils";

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
    isPremium: false,
    aiEngineConfig: DEFAULT_AI_ENGINE_CONFIG,
    onAiEngineConfigChange: vi.fn(),
    onValidateAiProvider: vi.fn().mockResolvedValue({ ok: true, latency_ms: 100, error: null }),
  };
}

describe("SettingsCenterModal license status action", () => {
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

  it("calls onToggleSoundEnabled when the sound effects switch is clicked", () => {
    const props = baseProps();
    render(<SettingsCenterModal {...props} />);

    fireEvent.click(screen.getByRole("switch", { name: "Sound Effects" }));

    expect(props.onToggleSoundEnabled).toHaveBeenCalledTimes(1);
  });

  it("reflects the disabled state when soundEnabled is false", () => {
    const props = { ...baseProps(), soundEnabled: false };
    render(<SettingsCenterModal {...props} />);

    expect(screen.getByRole("switch", { name: "Sound Effects" })).toHaveAttribute("aria-checked", "false");
  });
});
