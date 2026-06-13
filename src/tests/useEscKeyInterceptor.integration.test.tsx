import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { QuickSettingsBar, type QuickSettingsBarProps } from "../components/QuickSettingsBar";
import { useGlobalKeydown, stopGlobalKeydownDispatch } from "../hooks/useGlobalKeydown";

vi.mock("../hooks/useGlobalKeydown", () => ({ useGlobalKeydown: vi.fn(), stopGlobalKeydownDispatch: vi.fn() }));

function createQuickSettingsBarProps(overrides: Partial<QuickSettingsBarProps> = {}): QuickSettingsBarProps {
  return { onUserGuideClick: vi.fn(), onLicenseClick: vi.fn(), ...overrides };
}

describe("Escape key and dropdown integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not call stopGlobalKeydownDispatch when Escape closes language menu", async () => {
    render(<QuickSettingsBar {...createQuickSettingsBarProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    expect(vi.mocked(stopGlobalKeydownDispatch)).not.toHaveBeenCalled();
  });

  it("Escape key event does not have preventDefault called when language menu is open", async () => {
    render(<QuickSettingsBar {...createQuickSettingsBarProps()} />);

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
    render(<QuickSettingsBar {...createQuickSettingsBarProps()} />);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  it("multiple Escape presses are handled correctly", async () => {
    render(<QuickSettingsBar {...createQuickSettingsBarProps()} />);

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
    render(<QuickSettingsBar {...createQuickSettingsBarProps()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: "Escape" });
  });
});
