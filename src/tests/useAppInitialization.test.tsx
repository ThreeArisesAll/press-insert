import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, waitFor } from "./testUtils";
import { useAppInitialization } from "../hooks/useAppInitialization";
import { useLicenseStore } from "../store/useLicenseStore";

const mockStartClipboardMonitoring = vi.fn();
const mockRefreshLicenseLifecycle = vi.fn();

vi.mock("../api/tauri", () => ({
  startClipboardMonitoring: (...args: unknown[]) => mockStartClipboardMonitoring(...args),
}));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => true }));

describe("useAppInitialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStartClipboardMonitoring.mockResolvedValue(undefined);
    mockRefreshLicenseLifecycle.mockResolvedValue(undefined);
    useLicenseStore.setState({ license: null, isPro: false });
  });

  it("starts clipboard monitoring on first mount", async () => {
    renderHook(() => useAppInitialization());

    await waitFor(() => {
      expect(mockStartClipboardMonitoring).toHaveBeenCalledTimes(1);
    });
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

describe("useAppInitialization (non-Tauri environment)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("skips initialization when not in Tauri environment", async () => {
    vi.doMock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

    const { useAppInitialization: hook } = await import("../hooks/useAppInitialization");

    renderHook(() => hook());

    expect(mockStartClipboardMonitoring).not.toHaveBeenCalled();
  });
});
