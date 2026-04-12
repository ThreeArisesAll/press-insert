import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import Navbar from "@/components/Navbar";
import { MotionPreferenceProvider } from "@/hooks/useMotionPreference";

const useThemeMock = vi.fn();

vi.mock("next-themes", () => ({
  useTheme: () => useThemeMock(),
}));

describe("Navbar", () => {
  const setTheme = vi.fn();
  const renderNavbar = () =>
    render(
      <MotionPreferenceProvider>
        <Navbar />
      </MotionPreferenceProvider>,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    useThemeMock.mockReturnValue({
      theme: "dark",
      setTheme,
    });

    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() { }
        unobserve() { }
        disconnect() { }
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("toggles mobile navigation menu", () => {
    renderNavbar();

    const menuToggle = screen.getByRole("button", { name: "Toggle navigation menu" });
    fireEvent.click(menuToggle);

    expect(screen.getByRole("button", { name: "Close mobile menu" })).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("closes mobile menu when pressing Escape", () => {
    renderNavbar();

    fireEvent.click(screen.getByRole("button", { name: "Toggle navigation menu" }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("button", { name: "Close mobile menu" })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
  });

  it("closes mobile menu after selecting a link", () => {
    renderNavbar();

    fireEvent.click(screen.getByRole("button", { name: "Toggle navigation menu" }));

    const mobilePanel = document.getElementById("site-mobile-menu");
    expect(mobilePanel).toBeTruthy();

    const workflowLink = within(mobilePanel as HTMLElement).getByRole("link", { name: "Workflow" });
    fireEvent.click(workflowLink);

    expect(screen.queryByRole("button", { name: "Close mobile menu" })).not.toBeInTheDocument();
  });

  it("switches theme when the theme button is clicked", () => {
    renderNavbar();

    const switchThemeButtons = screen.getAllByRole("button", { name: "Switch to light theme" });
    fireEvent.click(switchThemeButtons[0]);

    expect(setTheme).toHaveBeenCalledWith("light");
  });
});
