import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, waitFor } from "./testUtils";
import { useAppInitialization } from "../hooks/useAppInitialization";
import { useLicenseStore } from "../store/useLicenseStore";

const mockStartClipboardMonitoring = vi.fn();
const mockRefreshLicenseLifecycle = vi.fn();

vi.mock("../api", () => ({ startClipboardMonitoring: (...args: unknown[]) => mockStartClipboardMonitoring(...args) }));

vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: () => true }));

describe("useAppInitialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockStartClipboardMonitoring.mockResolvedValue(undefined);
    mockRefreshLicenseLifecycle.mockResolvedValue(undefined);
    useLicenseStore.setState({ license: null });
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

  it("calls refreshLicenseLifecycle from useLicenseStore on first mount", async () => {
    const spy = vi.spyOn(useLicenseStore.getState(), "refreshLicenseLifecycle");
    spy.mockImplementation(mockRefreshLicenseLifecycle);

    renderHook(() => useAppInitialization());

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });

    spy.mockRestore();
  });

  it("continues if clipboard monitoring fails", async () => {
    mockStartClipboardMonitoring.mockRejectedValue(new Error("clipboard failed"));

    // Should not throw — error is caught internally
    renderHook(() => useAppInitialization());

    await waitFor(() => {
      expect(mockStartClipboardMonitoring).toHaveBeenCalledTimes(1);
    });
  });

  it("continues if refreshLicenseLifecycle fails", async () => {
    const spy = vi.spyOn(useLicenseStore.getState(), "refreshLicenseLifecycle");
    spy.mockRejectedValue(new Error("license refresh failed"));

    // Should not throw — error is caught internally via void .catch()
    renderHook(() => useAppInitialization());

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });

    spy.mockRestore();
  });
});
