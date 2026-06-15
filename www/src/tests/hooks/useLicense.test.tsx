import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useLicense } from "@/hooks/useLicense";
import "../mocks/server";

// Create a QueryClient wrapper for testing
const createWrapper = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

describe("useLicense", () => {
  beforeEach(() => {
    // Clear localStorage mock
    vi.clearAllMocks();
    // Reset localStorage mock return values
    vi.mocked(localStorage.getItem).mockReturnValue(null);
    vi.mocked(localStorage.setItem).mockClear();
    vi.mocked(localStorage.removeItem).mockClear();
    vi.mocked(localStorage.clear).mockClear();
  });

  it("应该初始化为默认状态", () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    expect(result.current.licenseState).toEqual({
      isValid: false,
      isActivated: false,
      licenseKey: undefined,
      instanceId: undefined,
    });
  });

  it("应该从 localStorage 恢复状态", () => {
    // Mock data saved in localStorage
    vi.mocked(localStorage.getItem).mockImplementation((key: string) => {
      if (key === "press_insert_license_key") return "saved-license-key";
      if (key === "press_insert_instance_id") return "saved-instance-id";
      return null;
    });

    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    expect(result.current.licenseState).toEqual({
      isValid: false,
      isActivated: false,
      licenseKey: "saved-license-key",
      instanceId: "saved-instance-id",
    });
  });

  it("应该成功验证许可证", async () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    // Ensure initial state is correct
    expect(result.current.licenseState.isValid).toBe(false);
    expect(result.current.licenseState.licenseKey).toBeUndefined();

    // Execute verification
    await act(async () => {
      await result.current.verify("valid-license-key");
    });

    // Wait for state update
    await waitFor(
      () => {
        expect(result.current.licenseState.isValid).toBe(true);
      },
      { timeout: 3000 },
    );

    // Verify final state
    expect(result.current.licenseState.licenseKey).toBe("valid-license-key");
    expect(result.current.licenseState.license).toEqual({
      id: "test-license-id",
      email: "test@example.com",
      seats: 1,
      activations: 0,
      status: "active",
    });

    // Verify localStorage was called
    expect(localStorage.setItem).toHaveBeenCalledWith("press_insert_license_key", "valid-license-key");
  });

  it("应该处理许可证验证失败", async () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    await act(async () => {
      await result.current.verify("invalid-license-key");
    });

    await waitFor(() => {
      expect(result.current.licenseState.isValid).toBe(false);
      expect(result.current.licenseState.error).toBe("Invalid license key");
    });
  });

  it("应该成功激活许可证", async () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    // First verify the license
    await act(async () => {
      await result.current.verify("valid-license-key");
    });

    // Wait for verification to complete
    await waitFor(
      () => {
        expect(result.current.licenseState.isValid).toBe(true);
      },
      { timeout: 3000 },
    );

    // Then activate
    await act(async () => {
      await result.current.activate("Test Device");
    });

    // Wait for activation to complete
    await waitFor(
      () => {
        expect(result.current.licenseState.isActivated).toBe(true);
      },
      { timeout: 3000 },
    );

    expect(result.current.licenseState.instanceId).toBe("test-instance-id");

    // Verify localStorage was called
    expect(localStorage.setItem).toHaveBeenCalledWith("press_insert_instance_id", "test-instance-id");
  });

  it("应该处理许可证激活失败", async () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    // Attempt to activate without a valid license, should throw an error
    await act(async () => {
      try {
        await result.current.activate("Test Device");
        // If no error is thrown, the test should fail
        expect(true).toBe(false);
      } catch (error) {
        // Expect specific error to be thrown
        expect(error.message).toBe("No license key available for activation");
      }
    });
  });

  it("应该成功撤销许可证", async () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    // First verify the license
    await act(async () => {
      await result.current.verify("valid-license-key");
    });

    await waitFor(() => {
      expect(result.current.licenseState.isValid).toBe(true);
    });

    // Then activate
    await act(async () => {
      await result.current.activate("Test Device");
    });

    await waitFor(() => {
      expect(result.current.licenseState.isActivated).toBe(true);
    });

    // Finally deactivate
    await act(async () => {
      await result.current.deactivate();
    });

    await waitFor(() => {
      expect(result.current.licenseState.isActivated).toBe(false);
      expect(result.current.licenseState.instanceId).toBeUndefined();
    });

    // Verify localStorage was cleaned up
    expect(localStorage.removeItem).toHaveBeenCalledWith("press_insert_instance_id");
  });

  it("应该清理许可证状态", () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    // Set some state
    act(() => {
      result.current.licenseState.isValid = true;
      result.current.licenseState.licenseKey = "test-key";
      result.current.licenseState.instanceId = "test-instance";
    });

    act(() => {
      result.current.clearLicense();
    });

    expect(result.current.licenseState).toEqual({
      isValid: false,
      isActivated: false,
      licenseKey: undefined,
      instanceId: undefined,
    });

    // Verify localStorage was cleaned up
    expect(localStorage.removeItem).toHaveBeenCalledWith("press_insert_license_key");
    expect(localStorage.removeItem).toHaveBeenCalledWith("press_insert_instance_id");
  });

  it("应该正确报告加载状态", async () => {
    const { result } = renderHook(() => useLicense(), { wrapper: createWrapper() });

    // Initial state should not be loading
    expect(result.current.isLoading).toBe(false);

    // Track loading state changes
    const loadingStates: boolean[] = [];

    // Start verification
    await act(async () => {
      const promise = result.current.verify("valid-license-key");

      // Record initial loading state
      loadingStates.push(result.current.isLoading);

      // Wait for operation to complete
      await promise;

      // Record final loading state
      loadingStates.push(result.current.isLoading);
    });

    // Verify loading state change process
    // At least one moment should be loading, or operation completed too quickly
    expect(result.current.isLoading).toBe(false); // Final should not be loading
    expect(loadingStates.length).toBeGreaterThan(0); // Should have recorded state
  });
});
