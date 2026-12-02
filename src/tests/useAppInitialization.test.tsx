import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "./testUtils";
import { useAppInitialization } from "../hooks/useAppInitialization";

const mockStartClipboardMonitoring = vi.fn();

vi.mock("../api", () => ({ startClipboardMonitoring: (...args: unknown[]) => mockStartClipboardMonitoring(...args) }));

vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: () => true }));

describe("useAppInitialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockStartClipboardMonitoring.mockResolvedValue(undefined);
  });

  it("starts clipboard monitoring on first mount", async () => {
    renderHook(() => useAppInitialization());

    await waitFor(() => {
      expect(mockStartClipboardMonitoring).toHaveBeenCalledTimes(1);
    });
  });

  it("does not start clipboard monitoring in desktop E2E mode", async () => {
    localStorage.setItem("press-insert-desktop-e2e", "true");

    renderHook(() => useAppInitialization());

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockStartClipboardMonitoring).not.toHaveBeenCalled();
  });

  it("continues if clipboard monitoring fails", async () => {
    mockStartClipboardMonitoring.mockRejectedValue(new Error("clipboard failed"));

    // Should not throw — error is caught internally
    renderHook(() => useAppInitialization());

    await waitFor(() => {
      expect(mockStartClipboardMonitoring).toHaveBeenCalledTimes(1);
    });
  });
});
