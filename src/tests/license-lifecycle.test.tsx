import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LicenseManager } from "../components/LicenseManager";
import { CreateLibraryModal } from "../components/modals/CreateLibraryModal";
import type { ActivationResult, License } from "../types";

const mockGetMachineCode = vi.fn<() => Promise<string>>();
const mockGetClipboardMaxItems = vi.fn<() => Promise<number>>();
const mockClipboardWriteText = vi.fn<(text: string) => Promise<void>>();

const mockActivateLicense = vi.fn<(licenseKey: string) => Promise<ActivationResult>>();
const mockRefreshLicenseLifecycle = vi.fn<() => Promise<void>>();

let mockLicense: License | null = null;
let mockIsPremium = false;

vi.mock("../api/license", () => ({
  licenseApi: {
    getMachineCode: () => mockGetMachineCode(),
  },
}));

vi.mock("../api/tauri", () => ({
  getClipboardMaxItems: () => mockGetClipboardMaxItems(),
}));

vi.mock("../store", () => ({
  useAppStore: (
    selector: (state: {
      license: License | null;
      isPremium: boolean;
      activateLicense: (licenseKey: string) => Promise<ActivationResult>;
      refreshLicenseLifecycle: () => Promise<void>;
    }) => unknown
  ) =>
    selector({
      license: mockLicense,
      isPremium: mockIsPremium,
      activateLicense: mockActivateLicense,
      refreshLicenseLifecycle: mockRefreshLicenseLifecycle,
    }),
  useModalStore: {
    getState: () => ({
      isAnyModalOpen: () => false,
      registerExternalDialog: () => {},
      unregisterExternalDialog: () => {},
    }),
  },
}));

function createLicense(overrides?: Partial<License>): License {
  return {
    id: 1,
    license_key: "ABCD1234EFGH5678IJKL9012",
    machine_code: "MACHINE-CODE-123",
    instance_id: "instance-123",
    activated_at: 1_700_000_000,
    last_validated_at: 1_700_000_000,
    validation_status: "active",
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
    is_active: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();

  mockGetMachineCode.mockResolvedValue("MACHINE-CODE-123");
  mockGetClipboardMaxItems.mockResolvedValue(1000);

  mockRefreshLicenseLifecycle.mockResolvedValue();
  mockClipboardWriteText.mockResolvedValue();

  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: mockClipboardWriteText,
    },
    configurable: true,
  });

  mockActivateLicense.mockResolvedValue({
    success: true,
    message: "Activated",
    license_info: null,
    requires_migration: false,
  });

  mockIsPremium = true;
  mockLicense = createLicense();
});

describe("License lifecycle UI logic", () => {
  it("shows single-device policy and active status for premium users", async () => {
    render(<LicenseManager />);

    expect(
      await screen.findByText(
        /single-device lifetime license\. migration\/deactivation is disabled/i
      )
    ).toBeInTheDocument();
    expect(screen.getByText("License Status")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^deactivate license$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry sync/i })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/enter your license key/i)).not.toBeInTheDocument();
  });

  it("activates once for non-premium users and trims input", async () => {
    mockIsPremium = false;
    mockLicense = createLicense({
      is_active: false,
      validation_status: "inactive",
    });

    render(<LicenseManager />);

    const input = await screen.findByPlaceholderText(/enter your license key/i);
    fireEvent.change(input, { target: { value: "  TEST-KEY-1234  " } });
    fireEvent.click(screen.getByRole("button", { name: /activate license/i }));

    await waitFor(() => {
      expect(mockActivateLicense).toHaveBeenCalledTimes(1);
      expect(mockActivateLicense).toHaveBeenCalledWith("TEST-KEY-1234");
    });
  });

  it("shows failure message when activation request fails", async () => {
    mockIsPremium = false;
    mockLicense = createLicense({
      is_active: false,
      validation_status: "inactive",
    });
    mockActivateLicense.mockResolvedValue({
      success: false,
      message: "Invalid license key",
      license_info: null,
      requires_migration: false,
    });

    render(<LicenseManager />);

    fireEvent.change(await screen.findByPlaceholderText(/enter your license key/i), {
      target: { value: "BAD-KEY" },
    });
    fireEvent.click(screen.getByRole("button", { name: /activate license/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid license key");
    expect(alert).toHaveClass("border-destructive/20", "bg-destructive/10", "text-destructive");
    expect(mockActivateLicense).toHaveBeenCalledTimes(1);
  });

  it("does not duplicate the fallback activation failure message when the request throws", async () => {
    mockIsPremium = false;
    mockLicense = createLicense({
      is_active: false,
      validation_status: "inactive",
    });
    mockActivateLicense.mockRejectedValue(new Error("Activation failed."));

    render(<LicenseManager />);

    fireEvent.change(await screen.findByPlaceholderText(/enter your license key/i), {
      target: { value: "BAD-KEY" },
    });
    fireEvent.click(screen.getByRole("button", { name: /activate license/i }));

    expect(await screen.findByText("Activation failed")).toBeInTheDocument();
    expect(screen.queryByText("Activation failed: Activation failed")).not.toBeInTheDocument();
    expect(screen.queryByText("Activation failed.: Activation failed.")).not.toBeInTheDocument();
    expect(mockActivateLicense).toHaveBeenCalledTimes(1);
  });

  it("normalizes a prefixed activation error and preserves the actual reason", async () => {
    mockIsPremium = false;
    mockLicense = createLicense({
      is_active: false,
      validation_status: "inactive",
    });
    mockActivateLicense.mockRejectedValue(
      new Error("Activation failed.: validation failed: license_key not found.")
    );

    render(<LicenseManager />);

    fireEvent.change(await screen.findByPlaceholderText(/enter your license key/i), {
      target: { value: "BAD-KEY" },
    });
    fireEvent.click(screen.getByRole("button", { name: /activate license/i }));

    expect(
      await screen.findByText("Validation failed: license_key not found.")
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Activation failed.: validation failed: license_key not found.")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Activation failed: validation failed: license_key not found.")
    ).not.toBeInTheDocument();
    expect(screen.queryByText("validation failed: license_key not found.")).not.toBeInTheDocument();
    expect(mockActivateLicense).toHaveBeenCalledTimes(1);
  });
});

describe("Create library free-limit regression", () => {
  function renderCreateLibraryModal(
    overrides?: Partial<React.ComponentProps<typeof CreateLibraryModal>>
  ) {
    const onClose = vi.fn();
    const onCreateLibrary = vi.fn().mockResolvedValue(undefined);

    render(
      <CreateLibraryModal
        isOpen
        onClose={onClose}
        onCreateLibrary={onCreateLibrary}
        isPremiumUser={false}
        customLibraryCount={0}
        {...overrides}
      />
    );

    return { onClose, onCreateLibrary };
  }

  it("uses a default free-tier limit of 1 custom library", async () => {
    renderCreateLibraryModal();

    expect(await screen.findByText(/free plan includes 1 custom library/i)).toBeInTheDocument();
  });

  it("blocks free users once they already have 1 custom library", async () => {
    renderCreateLibraryModal({ customLibraryCount: 1 });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/you have reached the free plan limit/i);
    expect(alert).toHaveClass("border-destructive/20", "bg-destructive/10", "text-destructive");
    expect(screen.queryByLabelText(/library name/i)).not.toBeInTheDocument();
  });
});
