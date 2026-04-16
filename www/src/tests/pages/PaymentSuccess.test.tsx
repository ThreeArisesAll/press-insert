import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PaymentSuccess from "@/pages/PaymentSuccess";

const trackEventMock = vi.fn();
const useClaimLicenseMock = vi.fn();
const setSearchParamsMock = vi.fn();
const mockSearchParams = new URLSearchParams();

vi.mock("@/hooks/useClaimLicense", () => ({
  useClaimLicense: (...args: unknown[]) => useClaimLicenseMock(...args),
}));

vi.mock("@/lib/analytics", () => ({
  trackEvent: (...args: unknown[]) => trackEventMock(...args),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useSearchParams: () => [mockSearchParams, setSearchParamsMock] as const,
  };
});

describe("PaymentSuccess page", () => {
  beforeEach(() => {
    trackEventMock.mockReset();
    useClaimLicenseMock.mockReset();
    setSearchParamsMock.mockReset();
    mockSearchParams.delete("claim_token");
    mockSearchParams.set("claim_token", "abcdefghijklmnopqrstuvwxyz123456");
  });

  it("removes claim_token from the router search params after a successful claim while keeping the license visible", async () => {
    useClaimLicenseMock.mockReturnValue({
      data: {
        licenseKey: "license-key-123",
        email: "buyer@example.com",
        status: "active",
        seats: 1,
      },
      isLoading: false,
      isError: false,
      error: null,
      failureCount: 0,
    });

    render(
      <MemoryRouter>
        <PaymentSuccess />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(setSearchParamsMock).toHaveBeenCalledWith(expect.any(URLSearchParams), {
        replace: true,
      });
    });

    const nextSearchParams = setSearchParamsMock.mock.calls.at(-1)?.[0] as URLSearchParams;
    expect(nextSearchParams.get("claim_token")).toBeNull();
    expect(screen.getByRole("heading", { name: "Your License Key" })).toBeInTheDocument();
    expect(screen.getByText("license-key-123")).toBeInTheDocument();
    expect(screen.queryByText("Missing claim token in callback URL.")).not.toBeInTheDocument();
    expect(trackEventMock).toHaveBeenCalledWith(
      "checkout_success",
      expect.objectContaining({
        has_email: true,
        seats: 1,
      })
    );
  });
});
