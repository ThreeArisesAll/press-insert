import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TextExpanderForDevTeams from "@/pages/TextExpanderForDevTeams";

describe("TextExpanderForDevTeams page", () => {
  it("renders key heading and role guide links", () => {
    render(
      <MemoryRouter>
        <TextExpanderForDevTeams />
      </MemoryRouter>
    );

    expect(
      screen.getByRole("heading", {
        name: "A text expander for dev teams that need faster updates with fewer omissions.",
      })
    ).toBeInTheDocument();

    expect(screen.getAllByRole("link", { name: "Download Free" })[0]).toHaveAttribute(
      "href",
      "/download"
    );
    expect(screen.getByRole("link", { name: "Sales Team Guide" })).toHaveAttribute(
      "href",
      "/text-expander-for-sales-teams"
    );
  });
});
