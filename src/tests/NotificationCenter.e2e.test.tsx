import { act, fireEvent, render, screen } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationCenter } from "../components/NotificationCenter";
import { useNotificationStore } from "../store/useNotificationStore";

describe("NotificationCenter e2e flow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    act(() => {
      useNotificationStore.getState().clear();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationStore.getState().clear();
    });
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("renders notification from store and supports manual dismiss", () => {
    render(<NotificationCenter />);

    act(() => {
      useNotificationStore
        .getState()
        .enqueue({ type: "error", message: "Failed to move content: db locked", autoDismissMs: null });
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Failed to move content: db locked");

    // Error notifications use text-background for contrast against destructive bg
    expect(alert.className).toContain("text-background");

    // Dismiss button has updated styling
    const dismissBtn = screen.getByRole("button", { name: "Dismiss notification" });
    expect(dismissBtn.className).toContain("mt-0.5");

    // X icon uses h-3 w-3 (reduced from h-3.5 w-3.5)
    const icon = dismissBtn.querySelector("svg");
    expect(icon!.className).toContain("h-3");
    expect(icon!.className).toContain("w-3");

    fireEvent.click(dismissBtn);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("auto dismisses after timeout", () => {
    render(<NotificationCenter />);

    act(() => {
      useNotificationStore.getState().enqueue({ type: "info", message: "Manual paste required", autoDismissMs: 1000 });
    });

    expect(screen.getByRole("status")).toHaveTextContent("Manual paste required");

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.queryByRole("status")).toBeNull();
  });
});
