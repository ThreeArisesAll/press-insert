import { fireEvent, render, screen } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuickSettingsBar } from "../components/QuickSettingsBar";

const mockSetTheme = vi.fn();
const mockSetWindowBehavior = vi.fn();
const mockSetAutoAppendComboSpace = vi.fn();
const mockSetContentItemTooltipEnabled = vi.fn();
const mockSetSoundEnabled = vi.fn();

let currentTheme = "light";
let currentWindowBehavior = "normal";
let currentAutoAppendComboSpace = true;
let currentContentItemTooltipEnabled = true;
let currentSoundEnabled = true;

vi.mock("../store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../store")>();
  return {
    ...actual,
    useTheme: () => currentTheme,
    useWindowBehavior: () => currentWindowBehavior,
    useAutoAppendComboSpace: () => currentAutoAppendComboSpace,
    useContentItemTooltipEnabled: () => currentContentItemTooltipEnabled,
    useSoundEnabled: () => currentSoundEnabled,
    useIsPro: () => false,
    useUIActions: () => ({
      setTheme: mockSetTheme,
      setWindowBehavior: mockSetWindowBehavior,
      setAutoAppendComboSpace: mockSetAutoAppendComboSpace,
      setContentItemTooltipEnabled: mockSetContentItemTooltipEnabled,
      setSoundEnabled: mockSetSoundEnabled,
    }),
  };
});

describe("QuickSettingsBar quick actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("triggers all quick action callbacks", () => {
    const onUserGuideClick = vi.fn();
    const onLicenseClick = vi.fn();
    render(<QuickSettingsBar onUserGuideClick={onUserGuideClick} onLicenseClick={onLicenseClick} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Auto-Space" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle Content Preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Open User Guide" }));
    fireEvent.click(screen.getByRole("button", { name: "License Status" }));

    expect(mockSetAutoAppendComboSpace).toHaveBeenCalledTimes(1);
    expect(mockSetContentItemTooltipEnabled).toHaveBeenCalledTimes(1);
    expect(mockSetWindowBehavior).toHaveBeenCalledWith("minimize");
    expect(onUserGuideClick).toHaveBeenCalledTimes(1);
    expect(onLicenseClick).toHaveBeenCalledTimes(1);
  });

  it("cycles theme via theme quick button", () => {
    currentTheme = "light";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Theme" }));

    expect(mockSetTheme).toHaveBeenCalledWith("dark");
    expect(mockSetTheme).toHaveBeenCalledTimes(1);
  });

  it("places window behavior button to the left of theme button", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    const labels = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));

    const windowBehaviorIndex = labels.indexOf("Toggle Window Mode");
    const themeIndex = labels.indexOf("Toggle Theme");

    expect(windowBehaviorIndex).toBeGreaterThanOrEqual(0);
    expect(themeIndex).toBeGreaterThanOrEqual(0);
    expect(windowBehaviorIndex).toBeLessThan(themeIndex);
  });

  it("cycles window behavior from always-on-top back to normal", () => {
    currentWindowBehavior = "always-on-top";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("normal");
    expect(mockSetWindowBehavior).toHaveBeenCalledTimes(1);
  });
});
