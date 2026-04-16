import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BuyNowButton } from "@/components/BuyNowButton";

const mockCreateCheckoutSession = vi.fn();

vi.mock("@/lib/checkout-api", () => ({
  createCheckoutSession: (request: unknown) => mockCreateCheckoutSession(request),
}));

describe("BuyNowButton", () => {
  const mockAssign = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateCheckoutSession.mockResolvedValue({
      success: true,
      checkoutUrl: "https://checkout.lemonsqueezy.com/example",
    });

    Object.defineProperty(window, "location", {
      value: {
        assign: mockAssign,
      },
      writable: true,
    });
  });

  it("renders default button text", () => {
    render(<BuyNowButton />);
    expect(screen.getByText("Get Lifetime Pro")).toBeInTheDocument();
  });

  it("renders custom button text", () => {
    render(<BuyNowButton>Get Pro License</BuyNowButton>);
    expect(screen.getByText("Get Pro License")).toBeInTheDocument();
  });

  it("applies custom css class", () => {
    render(<BuyNowButton className="custom-class" />);
    const button = screen.getByRole("button");
    expect(button).toHaveClass("custom-class");
  });

  it("stays disabled when disabled prop is passed", () => {
    render(<BuyNowButton disabled />);
    const button = screen.getByRole("button");
    expect(button).toBeDisabled();
  });

  it("creates checkout session and redirects to lemon checkout url", async () => {
    render(<BuyNowButton email="test@example.com" />);

    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => {
      expect(mockCreateCheckoutSession).toHaveBeenCalledWith({ email: "test@example.com" });
    });

    expect(mockAssign).toHaveBeenCalledWith("https://checkout.lemonsqueezy.com/example");
  });

  it("shows unavailable state when checkout session creation fails", async () => {
    mockCreateCheckoutSession.mockResolvedValueOnce({
      success: false,
      error: "checkout failed",
    });

    render(<BuyNowButton />);
    fireEvent.click(screen.getByRole("button"));

    await waitFor(() => {
      expect(screen.getByText("Payment Unavailable")).toBeInTheDocument();
    });

    expect(mockAssign).not.toHaveBeenCalled();
  });

  it("disables while redirecting to checkout", async () => {
    let resolveRequest: (value: unknown) => void;
    const pendingPromise = new Promise((resolve) => {
      resolveRequest = resolve;
    });

    mockCreateCheckoutSession.mockReturnValueOnce(pendingPromise);

    render(<BuyNowButton />);
    const button = screen.getByRole("button");
    fireEvent.click(button);

    expect(button).toBeDisabled();
    expect(screen.getByText(/Redirecting(\.\.\.|…)/)).toBeInTheDocument();

    resolveRequest!({
      success: true,
      checkoutUrl: "https://checkout.lemonsqueezy.com/example-2",
    });

    await waitFor(() => {
      expect(mockAssign).toHaveBeenCalledWith("https://checkout.lemonsqueezy.com/example-2");
    });
  });
});
