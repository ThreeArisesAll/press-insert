import { fireEvent, render, screen } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NavBar } from "../components/NavBar";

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

describe("NavBar quick actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("triggers all quick action callbacks", () => {
    const onUserGuideClick = vi.fn();
    const onLicenseClick = vi.fn();
    const onOpenSettings = vi.fn();
    render(<NavBar onUserGuideClick={onUserGuideClick} onLicenseClick={onLicenseClick} onOpenSettings={onOpenSettings} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Auto-Space" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle Content Preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Open User Guide" }));
    fireEvent.click(screen.getByRole("button", { name: "License Status" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));

    expect(mockSetAutoAppendComboSpace).toHaveBeenCalledTimes(1);
    expect(mockSetContentItemTooltipEnabled).toHaveBeenCalledTimes(1);
    expect(mockSetWindowBehavior).toHaveBeenCalledWith("minimize");
    expect(onUserGuideClick).toHaveBeenCalledTimes(1);
    expect(onLicenseClick).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("cycles theme via theme quick button", () => {
    currentTheme = "light";
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Theme" }));

    expect(mockSetTheme).toHaveBeenCalledWith("dark");
    expect(mockSetTheme).toHaveBeenCalledTimes(1);
  });

  it("places window behavior button to the left of theme button", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    const labels = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));

    const windowBehaviorIndex = labels.indexOf("Toggle Window Mode");
    const themeIndex = labels.indexOf("Toggle Theme");

    expect(windowBehaviorIndex).toBeGreaterThanOrEqual(0);
    expect(themeIndex).toBeGreaterThanOrEqual(0);
    expect(windowBehaviorIndex).toBeLessThan(themeIndex);
  });

  it("cycles window behavior from always-on-top back to normal", () => {
    currentWindowBehavior = "always-on-top";
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("normal");
    expect(mockSetWindowBehavior).toHaveBeenCalledTimes(1);
  });
});
