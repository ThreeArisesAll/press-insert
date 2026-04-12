import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import Pricing from "@/components/Pricing";

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light" }),
}));

vi.mock("@/components/ui/waves-background", () => ({
  Waves: () => null,
}));

vi.mock("@/components/BuyNowButton", () => ({
  default: () => <div>BuyNowButton</div>,
}));

vi.mock("@/lib/analytics", () => ({
  trackEvent: vi.fn(),
}));

vi.mock("@/lib/landingMotion", () => ({
  landingRevealProps: () => ({}),
}));

describe("Pricing component", () => {
  it("advertises only Windows and macOS support", () => {
    render(<Pricing />);

    expect(screen.getByText("Windows and macOS support")).toBeInTheDocument();
  });
});
