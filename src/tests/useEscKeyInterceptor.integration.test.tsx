import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { NavBar, type NavBarProps } from "../components/NavBar";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "../hooks/useGlobalKeydown";

vi.mock("../hooks/useGlobalKeydown", () => ({ useGlobalKeydown: vi.fn(), stopGlobalKeydownDispatch: vi.fn() }));

function createNavBarProps(overrides: Partial<NavBarProps> = {}): NavBarProps {
  return {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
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

describe("Escape key and dropdown integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not call stopGlobalKeydownDispatch when Escape closes language menu", async () => {
    render(<NavBar {...createNavBarProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    expect(vi.mocked(stopGlobalKeydownDispatch)).not.toHaveBeenCalled();
  });

  it("Escape key event does not have preventDefault called when language menu is open", async () => {
    render(<NavBar {...createNavBarProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    const menu = screen.getByRole("menu");
    const keyDownEvent = fireEvent.keyDown(menu, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    expect(keyDownEvent).toBe(true);
  });

  it("language menu closes on Escape even when other buttons are rendered", async () => {
    render(<NavBar {...createNavBarProps()} />);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  it("multiple Escape presses are handled correctly", async () => {
    render(<NavBar {...createNavBarProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  it("Escape closes menu and subsequent Escape does not cause issues", async () => {
    render(<NavBar {...createNavBarProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: "Escape" });
  });
});
