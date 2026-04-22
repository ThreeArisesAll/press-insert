import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import FAQ from "@/components/FAQ";

vi.mock("@/lib/landingMotion", () => ({
  landingRevealProps: () => ({}),
}));

vi.mock("@/lib/analytics", () => ({
  trackEvent: vi.fn(),
}));

describe("FAQ component", () => {
  it("anchors the section around Rapid ID workflow questions", () => {
    render(<FAQ />);

    expect(screen.getByText("Rapid ID Questions Before You Install")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "Rapid ID FAQ: Download, Platforms, Pricing, Offline, and Licensing.",
      })
    ).toBeInTheDocument();
    expect(screen.getByText(/how Rapid ID retrieval fits the workflow/i)).toBeInTheDocument();
  });
});
