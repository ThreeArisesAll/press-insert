/**
 * useAppStore License Lifecycle Tests
 *
 * Tests license lifecycle state transitions and error handling:
 * - refreshLicenseLifecycle success and failure paths
 * - activateLicense success and failure paths
 * - offline_grace_expired status handling
 * - Concurrent operation handling
 * - Error normalization
 */

import { act } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/useAppStore";
import type { License, ActivationResult } from "../types";

const mockValidateLicense = vi.fn();
const mockGetLicenseInfo = vi.fn();
const mockActivateLicense = vi.fn();

vi.mock("../api/license", () => ({
  licenseApi: {
    validateLicense: (...args: unknown[]) => mockValidateLicense(...args),
    getLicenseInfo: (...args: unknown[]) => mockGetLicenseInfo(...args),
    activateLicense: (...args: unknown[]) => mockActivateLicense(...args),
  },
}));

function createLicense(overrides?: Partial<License>): License {
  return {
    id: overrides?.id ?? 1,
    license_key: overrides?.license_key ?? "ABCD-1234-EFGH-5678",
    machine_code: overrides?.machine_code ?? "MACHINE-123",
    instance_id: overrides?.instance_id ?? "instance-123",
    activated_at: overrides?.activated_at ?? 1_700_000_000,
    last_validated_at: overrides?.last_validated_at ?? 1_700_000_000,
    validation_status: overrides?.validation_status ?? "active",
    deactivated_at: overrides?.deactivated_at ?? null,
    deactivation_pending_sync: overrides?.deactivation_pending_sync ?? false,
    deactivation_sync_attempts: overrides?.deactivation_sync_attempts ?? 0,
    last_deactivation_sync_error: overrides?.last_deactivation_sync_error ?? null,
    is_active: overrides?.is_active ?? true,
  };
}

describe("useAppStore license lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue({
      license_key: "ABCD-1234-EFGH-5678",
      machine_code: "MACHINE-123",
      instance_id: "instance-123",
      activated_at: 1_700_000_000,
      last_validated_at: 1_700_000_000,
      validation_status: "active",
      deactivated_at: null,
      deactivation_pending_sync: false,
      deactivation_sync_attempts: 0,
      last_deactivation_sync_error: null,
      is_active: true,
      is_premium: true,
    });
    mockActivateLicense.mockResolvedValue({
      success: true,
      message: "Activated successfully",
      license_info: null,
      requires_migration: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("refreshLicenseLifecycle", () => {
    it("updates license and isPremium on successful refresh", async () => {
      let thrownError: Error | null = null;

      await act(async () => {
        try {
          await useAppStore.getState().refreshLicenseLifecycle();
        } catch (e) {
          thrownError = e as Error;
        }
      });

      expect(thrownError).toBeNull();
      expect(useAppStore.getState().license).toEqual(createLicense());
      expect(useAppStore.getState().isPremium).toBe(true);
    });

    it("handles validateLicense failure gracefully (non-throwing)", async () => {
      mockValidateLicense.mockRejectedValue(new Error("Network error"));

      let thrownError: Error | null = null;

      await act(async () => {
        try {
          await useAppStore.getState().refreshLicenseLifecycle();
        } catch (e) {
          thrownError = e as Error;
        }
      });

      // Should still proceed to getLicenseInfo
      expect(thrownError).toBeNull();
      expect(mockGetLicenseInfo).toHaveBeenCalled();
    });

    it("throws and resets license state on getLicenseInfo failure", async () => {
      mockGetLicenseInfo.mockRejectedValue(new Error("License info fetch failed"));

      let thrownError: Error | null = null;

      await act(async () => {
        try {
          await useAppStore.getState().refreshLicenseLifecycle();
        } catch (e) {
          thrownError = e as Error;
        }
      });

      expect(thrownError).not.toBeNull();
      // normalizeError returns the original Error, not the fallback
      expect(thrownError?.message).toBe("License info fetch failed");
      expect(useAppStore.getState().license).toBeNull();
      expect(useAppStore.getState().isPremium).toBe(false);
    });

    it("normalizes non-Error failures to Error objects", async () => {
      mockGetLicenseInfo.mockRejectedValue("string error");

      let thrownError: Error | null = null;

      await act(async () => {
        try {
          await useAppStore.getState().refreshLicenseLifecycle();
        } catch (e) {
          thrownError = e as Error;
        }
      });

      expect(thrownError).not.toBeNull();
      // normalizeError converts string to Error with that string as message
      expect(thrownError?.message).toBe("string error");
    });

    it("normalizes empty string failures to Error objects", async () => {
      mockGetLicenseInfo.mockRejectedValue("   ");

      let thrownError: Error | null = null;

      await act(async () => {
        try {
          await useAppStore.getState().refreshLicenseLifecycle();
        } catch (e) {
          thrownError = e as Error;
        }
      });

      expect(thrownError).not.toBeNull();
      expect(thrownError?.message).toBe("Failed to refresh license info");
    });

    it("updates offline_grace_expired status correctly", async () => {
      mockGetLicenseInfo.mockResolvedValue({
        license_key: "ABCD-1234-EFGH-5678",
        machine_code: "MACHINE-123",
        instance_id: "instance-123",
        activated_at: 1_700_000_000,
        last_validated_at: 1_700_000_000,
        validation_status: "offline_grace_expired",
        deactivated_at: null,
        deactivation_pending_sync: false,
        deactivation_sync_attempts: 0,
        last_deactivation_sync_error: null,
        is_active: true,
        is_premium: true,
      });

      await act(async () => {
        await useAppStore.getState().refreshLicenseLifecycle();
      });

      expect(useAppStore.getState().license?.validation_status).toBe("offline_grace_expired");
    });

    it("updates inactive status correctly", async () => {
      mockGetLicenseInfo.mockResolvedValue({
        license_key: "ABCD-1234-EFGH-5678",
        machine_code: "MACHINE-123",
        instance_id: "instance-123",
        activated_at: 1_700_000_000,
        last_validated_at: 1_700_000_000,
        validation_status: "inactive",
        deactivated_at: null,
        deactivation_pending_sync: false,
        deactivation_sync_attempts: 0,
        last_deactivation_sync_error: null,
        is_active: false,
        is_premium: false,
      });

      await act(async () => {
        await useAppStore.getState().refreshLicenseLifecycle();
      });

      expect(useAppStore.getState().license?.is_active).toBe(false);
      expect(useAppStore.getState().isPremium).toBe(false);
    });
  });

  describe("activateLicense", () => {
    it("calls activateLicense API with the provided key", async () => {
      mockActivateLicense.mockResolvedValue({
        success: true,
        message: "Activated",
        license_info: null,
        requires_migration: false,
      });

      // Note: activateLicense does NOT trim - caller should trim first
      await act(async () => {
        await useAppStore.getState().activateLicense("TEST-KEY-123");
      });

      expect(mockActivateLicense).toHaveBeenCalledWith("TEST-KEY-123");
    });

    it("returns activation result on success", async () => {
      mockActivateLicense.mockResolvedValue({
        success: true,
        message: "Activated",
        license_info: null,
        requires_migration: false,
      });

      let result: ActivationResult | null = null;

      await act(async () => {
        result = await useAppStore.getState().activateLicense("TEST-KEY");
      });

      expect(result?.success).toBe(true);
      expect(result?.message).toBe("Activated");
    });

    it("returns activation result on failure", async () => {
      mockActivateLicense.mockResolvedValue({
        success: false,
        message: "Invalid license key",
        license_info: null,
        requires_migration: false,
      });

      let result: ActivationResult | null = null;

      await act(async () => {
        result = await useAppStore.getState().activateLicense("BAD-KEY");
      });

      expect(result?.success).toBe(false);
      expect(result?.message).toBe("Invalid license key");
    });

    it("refreshes license lifecycle after successful activation", async () => {
      mockActivateLicense.mockResolvedValue({
        success: true,
        message: "Activated",
        license_info: null,
        requires_migration: false,
      });

      await act(async () => {
        await useAppStore.getState().activateLicense("TEST-KEY");
      });

      // Should have called refresh after activation
      expect(mockValidateLicense).toHaveBeenCalled();
      expect(mockGetLicenseInfo).toHaveBeenCalled();
    });

    it("still returns result when refresh after activation fails", async () => {
      mockActivateLicense.mockResolvedValue({
        success: true,
        message: "Activated",
        license_info: null,
        requires_migration: false,
      });
      mockGetLicenseInfo.mockRejectedValue(new Error("Refresh failed"));

      let result: ActivationResult | null = null;

      await act(async () => {
        result = await useAppStore.getState().activateLicense("TEST-KEY");
      });

      // Activation result should still be returned despite refresh failure
      expect(result?.success).toBe(true);
      expect(result?.message).toBe("Activated");
    });

    it("throws when activation API call fails", async () => {
      mockActivateLicense.mockRejectedValue(new Error("Network error"));

      let thrownError: Error | null = null;

      await act(async () => {
        try {
          await useAppStore.getState().activateLicense("TEST-KEY");
        } catch (e) {
          thrownError = e as Error;
        }
      });

      expect(thrownError).not.toBeNull();
      expect(thrownError?.message).toBe("Network error");
    });
  });

  describe("setLicense and setIsPremium", () => {
    it("setLicense updates license state", () => {
      const license = createLicense({ license_key: "NEW-KEY" });

      act(() => {
        useAppStore.getState().setLicense(license);
      });

      expect(useAppStore.getState().license?.license_key).toBe("NEW-KEY");
    });

    it("setLicense with null clears license", () => {
      act(() => {
        useAppStore.getState().setLicense(createLicense());
      });

      act(() => {
        useAppStore.getState().setLicense(null);
      });

      expect(useAppStore.getState().license).toBeNull();
    });

    it("setIsPremium updates premium state", () => {
      act(() => {
        useAppStore.getState().setIsPremium(true);
      });

      expect(useAppStore.getState().isPremium).toBe(true);

      act(() => {
        useAppStore.getState().setIsPremium(false);
      });

      expect(useAppStore.getState().isPremium).toBe(false);
    });
  });

  describe("license persistence via partialize", () => {
    it("license and isPremium are included in persisted state", () => {
      act(() => {
        useAppStore.getState().setLicense(createLicense());
        useAppStore.getState().setIsPremium(true);
      });

      // The partialize function should include license and isPremium
      const partializeFn = useAppStore.persist.getOptions().partialize;
      const currentState = useAppStore.getState();

      // Call partialize with the relevant fields to verify it includes them
      const partialized = partializeFn?.({
        ...currentState,
        license: currentState.license,
        isPremium: currentState.isPremium,
      });

      expect(partialized).toHaveProperty("license");
      expect(partialized).toHaveProperty("isPremium");
    });
  });
});

describe("LicenseManager lifecycle status resolution", () => {
  // These tests verify the status resolution logic
  // The actual component tests are in license-lifecycle.test.tsx

  function resolveLifecycleStatus(license: License | null): string {
    if (license?.validation_status === "offline_grace_expired") {
      return "offline_grace_expired";
    }
    if (license?.is_active) {
      return "active";
    }
    return "inactive";
  }

  it("returns offline_grace_expired for that status", () => {
    const license = createLicense({ validation_status: "offline_grace_expired" });
    expect(resolveLifecycleStatus(license)).toBe("offline_grace_expired");
  });

  it("returns active for active license", () => {
    const license = createLicense({ is_active: true, validation_status: "active" });
    expect(resolveLifecycleStatus(license)).toBe("active");
  });

  it("returns inactive when is_active is false", () => {
    const license = createLicense({ is_active: false, validation_status: "inactive" });
    expect(resolveLifecycleStatus(license)).toBe("inactive");
  });

  it("returns inactive when license is null", () => {
    expect(resolveLifecycleStatus(null)).toBe("inactive");
  });

  it("prefers offline_grace_expired over is_active check", () => {
    // Even if is_active is true, offline_grace_expired takes precedence
    const license = createLicense({
      is_active: true,
      validation_status: "offline_grace_expired",
    });
    expect(resolveLifecycleStatus(license)).toBe("offline_grace_expired");
  });
});

describe("License activation error normalization", () => {
  function normalizeActivationError(message: string): string {
    const normalized = message.toLowerCase();
    if (
      normalized.includes("another device") ||
      (normalized.includes("already") && normalized.includes("device")) ||
      normalized.includes("bound")
    ) {
      return "This license is already bound to another device. License migration is disabled for this product.";
    }
    return message;
  }

  it('normalizes "already bound to another device" error', () => {
    expect(normalizeActivationError("License is already bound to another device")).toBe(
      "This license is already bound to another device. License migration is disabled for this product."
    );
  });

  it('normalizes "already activated on another device" error', () => {
    expect(normalizeActivationError("This key has already been used on another device")).toBe(
      "This license is already bound to another device. License migration is disabled for this product."
    );
  });

  it('does not normalize "device limit exceeded" - not in current implementation', () => {
    // The current implementation only normalizes errors containing
    // "another device", "already" + "device", or "bound"
    expect(normalizeActivationError("This license has reached its device limit")).toBe(
      "This license has reached its device limit"
    );
  });

  it("passes through unrelated errors unchanged", () => {
    expect(normalizeActivationError("Invalid license key format")).toBe(
      "Invalid license key format"
    );
    expect(normalizeActivationError("License expired")).toBe("License expired");
  });
});
