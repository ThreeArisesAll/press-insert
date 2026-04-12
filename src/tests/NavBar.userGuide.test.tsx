import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NavBar, type NavBarProps } from "../components/NavBar";
import packageJson from "../../package.json";

function createNavBarProps(overrides: Partial<NavBarProps> = {}): NavBarProps {
  return {
    theme: "light",
    windowBehavior: "normal",
    autoAppendComboSpace: true,
    directInsertEnabled: true,
    contentItemTooltipEnabled: true,
    isPremium: false,
    onThemeChange: vi.fn(),
    onWindowBehaviorChange: vi.fn(),
    onToggleAutoAppendComboSpace: vi.fn(),
    onToggleDirectInsert: vi.fn(),
    onToggleContentItemTooltip: vi.fn(),
    onUserGuideClick: vi.fn(),
    onLicenseClick: vi.fn(),
    onOpenSettings: vi.fn(),
    ...overrides,
  };
}

describe("NavBar quick actions", () => {
  it("renders app version after product name", () => {
    render(<NavBar {...createNavBarProps()} />);

    expect(screen.getByText(`v${packageJson.version}`)).toBeInTheDocument();
  });

  it("triggers all quick action callbacks", () => {
    const props = createNavBarProps();
    render(<NavBar {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "Toggle Auto-Space" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle Direct Insert Mode" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle Content Tooltip" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Open User Guide" }));
    fireEvent.click(screen.getByRole("button", { name: "License Status" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Open Settings Center" }),
    );

    expect(props.onToggleAutoAppendComboSpace).toHaveBeenCalledTimes(1);
    expect(props.onToggleDirectInsert).toHaveBeenCalledTimes(1);
    expect(props.onToggleContentItemTooltip).toHaveBeenCalledTimes(1);
    expect(props.onWindowBehaviorChange).toHaveBeenCalledWith("minimize");
    expect(props.onUserGuideClick).toHaveBeenCalledTimes(1);
    expect(props.onLicenseClick).toHaveBeenCalledTimes(1);
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("cycles theme via theme quick button", () => {
    const onThemeChange = vi.fn();
    render(
      <NavBar
        {...createNavBarProps({
          theme: "light",
          onThemeChange,
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle Theme" }));

    expect(onThemeChange).toHaveBeenCalledWith("dark");
    expect(onThemeChange).toHaveBeenCalledTimes(1);
  });

  it("places window behavior button to the left of theme button", () => {
    render(<NavBar {...createNavBarProps()} />);

    const labels = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));

    const windowBehaviorIndex = labels.indexOf("Toggle Window Mode");
    const themeIndex = labels.indexOf("Toggle Theme");

    expect(windowBehaviorIndex).toBeGreaterThanOrEqual(0);
    expect(themeIndex).toBeGreaterThanOrEqual(0);
    expect(windowBehaviorIndex).toBeLessThan(themeIndex);
  });

  it("cycles window behavior from always-on-top back to normal", () => {
    const onWindowBehaviorChange = vi.fn();
    render(
      <NavBar
        {...createNavBarProps({
          windowBehavior: "always-on-top",
          onWindowBehaviorChange,
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle Window Mode" }));

    expect(onWindowBehaviorChange).toHaveBeenCalledWith("normal");
    expect(onWindowBehaviorChange).toHaveBeenCalledTimes(1);
  });
});
