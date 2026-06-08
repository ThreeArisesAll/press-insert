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
