import { fireEvent, render, screen } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavBar, type NavBarProps } from "../components/NavBar";

function createNavBarProps(overrides: Partial<NavBarProps> = {}): NavBarProps {
  return {
    theme: "light",
    windowBehavior: "normal",
    autoAppendComboSpace: true,
    contentItemTooltipEnabled: true,
    soundEnabled: true,
    isPro: false,
    onThemeChange: vi.fn(),
    onWindowBehaviorChange: vi.fn(),
    onToggleAutoAppendComboSpace: vi.fn(),
    onToggleContentItemTooltip: vi.fn(),
    onToggleSoundEnabled: vi.fn(),
    onUserGuideClick: vi.fn(),
    onLicenseClick: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
}

describe("NavBar window behavior — non-macOS", () => {
  it("cycles normal → minimize", () => {
    const onWindowBehaviorChange = vi.fn();
    render(<NavBar {...createNavBarProps({ windowBehavior: "normal", onWindowBehaviorChange })} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(onWindowBehaviorChange).toHaveBeenCalledWith("minimize");
  });

  it("cycles minimize → always-on-top", () => {
    const onWindowBehaviorChange = vi.fn();
    render(<NavBar {...createNavBarProps({ windowBehavior: "minimize", onWindowBehaviorChange })} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(onWindowBehaviorChange).toHaveBeenCalledWith("always-on-top");
  });

  it("cycles always-on-top → normal", () => {
    const onWindowBehaviorChange = vi.fn();
    render(<NavBar {...createNavBarProps({ windowBehavior: "always-on-top", onWindowBehaviorChange })} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(onWindowBehaviorChange).toHaveBeenCalledWith("normal");
  });
});

describe("NavBar window behavior — macOS", () => {
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.stubGlobal("navigator", { ...originalNavigator, platform: "MacIntel" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("cycles normal → always-on-top (only two modes)", () => {
    const onWindowBehaviorChange = vi.fn();
    render(<NavBar {...createNavBarProps({ windowBehavior: "normal", onWindowBehaviorChange })} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(onWindowBehaviorChange).toHaveBeenCalledWith("always-on-top");
  });

  it("cycles always-on-top → normal", () => {
    const onWindowBehaviorChange = vi.fn();
    render(<NavBar {...createNavBarProps({ windowBehavior: "always-on-top", onWindowBehaviorChange })} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(onWindowBehaviorChange).toHaveBeenCalledWith("normal");
  });

  it('resolves "minimize" to "normal" when toggling on macOS', () => {
    const onWindowBehaviorChange = vi.fn();
    render(<NavBar {...createNavBarProps({ windowBehavior: "minimize", onWindowBehaviorChange })} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    // "minimize" is not in the two-element array; nextIndex falls back to 0 = "normal"
    expect(onWindowBehaviorChange).toHaveBeenCalledWith("normal");
  });
});
