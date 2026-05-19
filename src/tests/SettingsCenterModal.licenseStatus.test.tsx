import React from "react";
import { render, screen } from "./testUtils";
import { describe, expect, it, vi } from "vitest";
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
});
