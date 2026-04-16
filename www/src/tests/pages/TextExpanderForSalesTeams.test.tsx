import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TextExpanderForSalesTeams from "@/pages/TextExpanderForSalesTeams";

describe("TextExpanderForSalesTeams page", () => {
  it("renders key heading and primary CTA links", () => {
    render(
      <MemoryRouter>
        <TextExpanderForSalesTeams />
      </MemoryRouter>
    );

    expect(
      screen.getByRole("heading", {
        name: "A text expander for sales teams that need faster follow-up without messaging drift.",
      })
    ).toBeInTheDocument();

    expect(screen.getAllByRole("link", { name: "Download Free" })[0]).toHaveAttribute(
      "href",
      "/download"
    );
    expect(screen.getByRole("link", { name: "Support Team Guide" })).toHaveAttribute(
      "href",
      "/text-expander-for-support-teams"
    );
  });
});
