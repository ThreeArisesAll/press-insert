import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLicenseStore } from "../store/useLicenseStore";
import { validateLicense, getLicenseInfo, activateLicense } from "../api";
import type { License, LicenseInfo } from "../types";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, validateLicense: vi.fn(), getLicenseInfo: vi.fn(), activateLicense: vi.fn() };
});

// Mock detectOS to return "win" by default so StoreKit path is skipped.
vi.mock("../lib/detectOS", () => ({ detectOS: vi.fn(() => "win" as const) }));

// Mock Tauri invoke to prevent real API calls.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const mockValidateLicense = vi.mocked(validateLicense);
const mockGetLicenseInfo = vi.mocked(getLicenseInfo);
const mockActivateLicense = vi.mocked(activateLicense);

function createLicenseInfo(overrides?: Partial<LicenseInfo>): LicenseInfo {
  return {
    is_active: true,
    is_premium: true,
    license_key: "ABCD1234EFGH5678IJKL9012",
    machine_code: "machine-123",
    activated_at: 1_700_000_000,
    last_validated_at: 1_700_000_001,
    validation_status: "active",
    instance_id: "instance-123",
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useLicenseStore.setState({ license: null });
});

// ---------------------------------------------------------------------------
// Simple setters
// ---------------------------------------------------------------------------
describe("useLicenseStore — setters", () => {
  it("sets license", () => {
    const license: License = {
      id: asContentId(1),
      license_key: "KEY",
      machine_code: "MC",
      instance_id: "IID",
      activated_at: 100,
      last_validated_at: 200,
      validation_status: "active",
      deactivated_at: null,
      deactivation_pending_sync: false,
      deactivation_sync_attempts: 0,
      last_deactivation_sync_error: null,
      is_active: true,
      is_premium: true,
    };
    useLicenseStore.getState().setLicense(license);
    expect(useLicenseStore.getState().license).toEqual(license);
  });

  it("clears license", () => {
    useLicenseStore.getState().setLicense(null);
    expect(useLicenseStore.getState().license).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// refreshLicenseLifecycle
// ---------------------------------------------------------------------------
describe("useLicenseStore — refreshLicenseLifecycle", () => {
  it("sets license with is_premium from getLicenseInfo", async () => {
    const info = createLicenseInfo({ is_premium: true });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue(info);

    await useLicenseStore.getState().refreshLicenseLifecycle();

    expect(useLicenseStore.getState().license?.is_premium).toBe(true);
    expect(useLicenseStore.getState().license).not.toBeNull();
    expect(useLicenseStore.getState().license!.license_key).toBe("ABCD1234EFGH5678IJKL9012");
    expect(useLicenseStore.getState().license!.is_active).toBe(true);
  });

  it("sets is_premium=false when license is not premium", async () => {
    const info = createLicenseInfo({ is_premium: false });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue(info);

    await useLicenseStore.getState().refreshLicenseLifecycle();

    expect(useLicenseStore.getState().license?.is_premium).toBe(false);
  });

  it("continues to getLicenseInfo even when validateLicense fails", async () => {
    const info = createLicenseInfo({ is_premium: true });
    mockValidateLicense.mockRejectedValue(new Error("validation failed"));
    mockGetLicenseInfo.mockResolvedValue(info);

    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await useLicenseStore.getState().refreshLicenseLifecycle();

    expect(useLicenseStore.getState().license?.is_premium).toBe(true);
    expect(mockGetLicenseInfo).toHaveBeenCalled();

    consoleSpy.mockRestore();
  });

  it("clears license when getLicenseInfo fails", async () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockRejectedValue(new Error("info failed"));

    await expect(useLicenseStore.getState().refreshLicenseLifecycle()).rejects.toThrow("info failed");

    expect(useLicenseStore.getState().license).toBeNull();
  });

  it("normalizes non-Error thrown values from getLicenseInfo", async () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockRejectedValue("string error");

    await expect(useLicenseStore.getState().refreshLicenseLifecycle()).rejects.toThrow("string error");
    expect(useLicenseStore.getState().license).toBeNull();
  });

  it("uses fallback message for empty string error from getLicenseInfo", async () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockRejectedValue("");

    await expect(useLicenseStore.getState().refreshLicenseLifecycle()).rejects.toThrow(
      "Failed to refresh license info",
    );
  });

  it("uses fallback message for non-string non-Error thrown value", async () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockRejectedValue(42);

    await expect(useLicenseStore.getState().refreshLicenseLifecycle()).rejects.toThrow(
      "Failed to refresh license info",
    );
  });

  it("maps LicenseInfo fields to License correctly", async () => {
    const info = createLicenseInfo({
      deactivated_at: 1_800_000_000,
      deactivation_pending_sync: true,
      deactivation_sync_attempts: 3,
      last_deactivation_sync_error: "sync error",
    });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue(info);

    await useLicenseStore.getState().refreshLicenseLifecycle();

    const license = useLicenseStore.getState().license!;
    expect(license.deactivated_at).toBe(1_800_000_000);
    expect(license.deactivation_pending_sync).toBe(true);
    expect(license.deactivation_sync_attempts).toBe(3);
    expect(license.last_deactivation_sync_error).toBe("sync error");
  });

  it("defaults optional LicenseInfo fields to null/0/false", async () => {
    const info = createLicenseInfo({
      deactivated_at: undefined,
      deactivation_pending_sync: undefined,
      deactivation_sync_attempts: undefined,
      last_deactivation_sync_error: undefined,
    });
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue(info);

    await useLicenseStore.getState().refreshLicenseLifecycle();

    const license = useLicenseStore.getState().license!;
    expect(license.deactivated_at).toBeNull();
    expect(license.deactivation_pending_sync).toBe(false);
    expect(license.deactivation_sync_attempts).toBe(0);
    expect(license.last_deactivation_sync_error).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// activateLicense
// ---------------------------------------------------------------------------
describe("useLicenseStore — activateLicense", () => {
  it("returns activation result and refreshes license", async () => {
    const info = createLicenseInfo({ is_premium: true });
    const result = { success: true, message: "Activated", license_info: null, requires_migration: false };
    mockActivateLicense.mockResolvedValue(result);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue(info);

    const activationResult = await useLicenseStore.getState().activateLicense("TEST-KEY");

    expect(activationResult).toEqual(result);
    expect(mockActivateLicense).toHaveBeenCalledWith("TEST-KEY");
    expect(useLicenseStore.getState().license?.is_premium).toBe(true);
  });

  it("re-throws activation API error", async () => {
    mockActivateLicense.mockRejectedValue(new Error("Invalid key"));

    await expect(useLicenseStore.getState().activateLicense("BAD-KEY")).rejects.toThrow("Invalid key");
  });

  it("still returns result when post-activation refresh fails", async () => {
    const result = { success: true, message: "Activated", license_info: null, requires_migration: false };
    mockActivateLicense.mockResolvedValue(result);
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockRejectedValue(new Error("refresh failed"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const activationResult = await useLicenseStore.getState().activateLicense("KEY");

    expect(activationResult).toEqual(result);

    consoleSpy.mockRestore();
  });
});
