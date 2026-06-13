import { fireEvent, render, screen } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuickSettingsBar } from "../components/QuickSettingsBar";

const mockSetWindowBehavior = vi.fn();
let currentWindowBehavior = "normal";

vi.mock("../store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../store")>();
  return {
    ...actual,
    useTheme: () => "light",
    useWindowBehavior: () => currentWindowBehavior,
    useAutoAppendComboSpace: () => true,
    useContentItemTooltipEnabled: () => true,
    useSoundEnabled: () => true,
    useIsPro: () => false,
    useUIActions: () => ({
      setTheme: vi.fn(),
      setWindowBehavior: mockSetWindowBehavior,
      setAutoAppendComboSpace: vi.fn(),
      setContentItemTooltipEnabled: vi.fn(),
      setSoundEnabled: vi.fn(),
    }),
  };
});

describe("QuickSettingsBar window behavior — non-macOS", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("cycles normal → minimize", () => {
    currentWindowBehavior = "normal";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("minimize");
  });

  it("cycles minimize → always-on-top", () => {
    currentWindowBehavior = "minimize";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("always-on-top");
  });

  it("cycles always-on-top → normal", () => {
    currentWindowBehavior = "always-on-top";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("normal");
  });
});

describe("QuickSettingsBar window behavior — macOS", () => {
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.stubGlobal("navigator", { ...originalNavigator, platform: "MacIntel" });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("cycles normal → always-on-top (only two modes)", () => {
    currentWindowBehavior = "normal";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("always-on-top");
  });

  it("cycles always-on-top → normal", () => {
    currentWindowBehavior = "always-on-top";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(mockSetWindowBehavior).toHaveBeenCalledWith("normal");
  });

  it('resolves "minimize" to "normal" when toggling on macOS', () => {
    currentWindowBehavior = "minimize";
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    // "minimize" is not in the two-element array; nextIndex falls back to 0 = "normal"
    expect(mockSetWindowBehavior).toHaveBeenCalledWith("normal");
  });
});
