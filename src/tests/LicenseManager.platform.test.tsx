import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "./testUtils";
import React from "react";
import type { LicenseInfo } from "../types";

// Mock detectOS — default to "mac".
vi.mock("../lib/detectOS", () => ({ detectOS: vi.fn(() => "mac" as const) }));

// Mock API functions.
const mockValidateLicense = vi.fn();
const mockGetLicenseInfo = vi.fn();
const mockActivateLicense = vi.fn();
const mockPurchasePro = vi.fn();
const mockRestorePurchases = vi.fn();

vi.mock("../api", () => ({
  validateLicense: (...args: unknown[]) => mockValidateLicense(...args),
  getLicenseInfo: (...args: unknown[]) => mockGetLicenseInfo(...args),
  activateLicense: (...args: unknown[]) => mockActivateLicense(...args),
  purchasePro: (...args: unknown[]) => mockPurchasePro(...args),
  restorePurchases: (...args: unknown[]) => mockRestorePurchases(...args),
}));

// Mock Tauri invoke.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { useLicenseStore } from "../store/useLicenseStore";
import { LicenseManager } from "../components/LicenseManager";

function createInactiveLicenseInfo(): LicenseInfo {
  return {
    is_active: false,
    is_premium: false,
    license_key: null,
    machine_code: "storekit-managed",
    activated_at: null,
    last_validated_at: null,
    validation_status: "inactive",
    instance_id: null,
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
  };
}

describe("LicenseManager platform rendering (macOS)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockValidateLicense.mockResolvedValue(undefined);
    mockGetLicenseInfo.mockResolvedValue(createInactiveLicenseInfo());
    mockRestorePurchases.mockResolvedValue(undefined);
    useLicenseStore.setState({ license: null });
  });

  it("renders purchase and restore buttons on macOS when not Pro", async () => {
    render(React.createElement(LicenseManager, { onClose: () => {} }));

    // Wait for the loading state to clear and the purchase button to appear.
    await waitFor(() => {
      expect(screen.getByText("Purchase Pro")).toBeTruthy();
    });

    // Should also have restore button.
    expect(screen.getByText("Restore Purchases")).toBeTruthy();
  });

  it("does not show license key input on macOS", async () => {
    render(React.createElement(LicenseManager, { onClose: () => {} }));

    // Wait for loading to finish.
    await waitFor(() => {
      expect(screen.getByText("Purchase Pro")).toBeTruthy();
    });

    // Should NOT contain a text input for license key.
    const inputs = screen.queryByRole("textbox");
    expect(inputs).toBeNull();
  });
});
