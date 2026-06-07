import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "./testUtils";
import { LicenseManager } from "../components/LicenseManager";

const { mockPlaySound, mockGetLastPlayedSoundPath } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

const mockActivateLicense = vi.fn();
const mockRefreshLicenseLifecycle = vi.fn().mockResolvedValue(undefined);

vi.mock("../store/useLicenseStore", () => ({
  useLicenseStore: (selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      license: null,
      activateLicense: mockActivateLicense,
      refreshLicenseLifecycle: mockRefreshLicenseLifecycle,
    };
    return selector(state);
  },
  useIsPro: () => false,
}));

describe("LicenseManager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRefreshLicenseLifecycle.mockResolvedValue(undefined);
  });

  it("renders the license manager dialog", () => {
    render(<LicenseManager />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows license key input after loading completes", async () => {
    render(<LicenseManager />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/enter your license key/i)).toBeInTheDocument();
    });
  });

  it("shows activate button after loading completes", async () => {
    render(<LicenseManager />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /activate/i })).toBeInTheDocument();
    });
  });

  it("disables activate button when license key is empty", async () => {
    render(<LicenseManager />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /activate/i })).toBeDisabled();
    });
  });

  it("enables activate button when license key is entered", async () => {
    render(<LicenseManager />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/enter your license key/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/enter your license key/i), { target: { value: "TEST-LICENSE-KEY" } });

    expect(screen.getByRole("button", { name: /activate/i })).not.toBeDisabled();
  });
});
