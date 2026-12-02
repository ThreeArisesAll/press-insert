import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "./testUtils";
import { useOnboarding } from "../hooks/useOnboarding";

const mockCheckAccessibility = vi.fn();
const mockCheckMicrophone = vi.fn();
const mockIsTauriEnvironment = vi.fn(() => true);

vi.mock("../api", () => ({
  checkAccessibilityPermission: (...args: unknown[]) => mockCheckAccessibility(...args),
  checkMicrophonePermission: (...args: unknown[]) => mockCheckMicrophone(...args),
}));

vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: () => mockIsTauriEnvironment() }));

describe("useOnboarding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockIsTauriEnvironment.mockReturnValue(true);
  });

  it("shows onboarding when accessibility is not granted", async () => {
    mockCheckAccessibility.mockResolvedValue("notDetermined");
    mockCheckMicrophone.mockResolvedValue("granted");

    const { result } = renderHook(() => useOnboarding());

    // Initial state: showOnboarding = true (Tauri env)
    expect(result.current.showOnboarding).toBe(true);

    await waitFor(() => {
      expect(mockCheckAccessibility).toHaveBeenCalled();
    });

    // Still true because accessibility is not granted
    expect(result.current.showOnboarding).toBe(true);
  });

  it("does not wait on microphone permission", async () => {
    mockCheckAccessibility.mockResolvedValue("granted");
    mockCheckMicrophone.mockResolvedValue("denied");

    const { result } = renderHook(() => useOnboarding());

    await waitFor(() => {
      expect(result.current.showOnboarding).toBe(false);
    });

    expect(mockCheckMicrophone).not.toHaveBeenCalled();
  });

  it("hides onboarding when both permissions are granted", async () => {
    mockCheckAccessibility.mockResolvedValue("granted");
    mockCheckMicrophone.mockResolvedValue("granted");

    const { result } = renderHook(() => useOnboarding());

    expect(result.current.showOnboarding).toBe(true);

    await waitFor(() => {
      expect(result.current.showOnboarding).toBe(false);
    });
  });

  it("hides onboarding when both are notApplicable", async () => {
    mockCheckAccessibility.mockResolvedValue("notApplicable");
    mockCheckMicrophone.mockResolvedValue("notApplicable");

    const { result } = renderHook(() => useOnboarding());

    await waitFor(() => {
      expect(result.current.showOnboarding).toBe(false);
    });
  });

  it("dismiss callback hides onboarding immediately", async () => {
    mockCheckAccessibility.mockResolvedValue("notDetermined");
    mockCheckMicrophone.mockResolvedValue("notDetermined");

    const { result } = renderHook(() => useOnboarding());

    await waitFor(() => {
      expect(mockCheckAccessibility).toHaveBeenCalled();
    });

    expect(result.current.showOnboarding).toBe(true);

    act(() => {
      result.current.dismiss();
    });

    expect(result.current.showOnboarding).toBe(false);
  });

  it("skips permission checks in non-Tauri environments", async () => {
    mockIsTauriEnvironment.mockReturnValue(false);

    const { result } = renderHook(() => useOnboarding());

    await waitFor(() => {
      expect(result.current.showOnboarding).toBe(false);
    });

    expect(mockCheckAccessibility).not.toHaveBeenCalled();
    expect(mockCheckMicrophone).not.toHaveBeenCalled();
  });

  it("skips permission checks in desktop E2E mode", async () => {
    localStorage.setItem("press-insert-desktop-e2e", "true");

    const { result } = renderHook(() => useOnboarding());

    await waitFor(() => {
      expect(result.current.showOnboarding).toBe(false);
    });

    expect(mockCheckAccessibility).not.toHaveBeenCalled();
    expect(mockCheckMicrophone).not.toHaveBeenCalled();
  });

  it("does not poll when permissions are already granted", async () => {
    vi.useFakeTimers();
    try {
      mockCheckAccessibility.mockResolvedValue("granted");
      mockCheckMicrophone.mockResolvedValue("granted");

      renderHook(() => useOnboarding());

      await vi.runOnlyPendingTimersAsync();
      await Promise.resolve();

      expect(mockCheckAccessibility).toHaveBeenCalledTimes(1);
      expect(mockCheckMicrophone).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(10_000);
      await Promise.resolve();

      expect(mockCheckAccessibility).toHaveBeenCalledTimes(1);
      expect(mockCheckMicrophone).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
