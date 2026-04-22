import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TextExpanderForSupportTeams from "@/pages/TextExpanderForSupportTeams";

describe("TextExpanderForSupportTeams page", () => {
  it("renders key heading and Rapid ID workflow copy", () => {
    render(
      <MemoryRouter>
        <TextExpanderForSupportTeams />
      </MemoryRouter>
    );

    expect(
      screen.getByRole("heading", {
        name: "A text expander for support teams that need speed without sacrificing accuracy.",
      })
    ).toBeInTheDocument();

    expect(screen.getByText("Rapid ID support execution")).toBeInTheDocument();
    expect(
      screen.getByText(/Use Quick Insert by Rapid ID for rapid, deterministic retrieval\./)
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Download Free" })[0]).toHaveAttribute(
      "href",
      "/download"
    );
  });
});
