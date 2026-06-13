import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Download from "@/pages/Download";

describe("Download page", () => {
  it("renders download guidance and support link", () => {
    render(
      <MemoryRouter>
        <Download />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Download PressInsert" })).toBeInTheDocument();
    expect(screen.getByText(/start using Rapid ID retrieval immediately/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Need Help Installing" })).toHaveAttribute(
      "href",
      expect.stringContaining("mailto:support@press-insert.threeaa.com"),
    );
  });

  it("shows disabled Windows and macOS buttons when direct links are not configured", () => {
    render(
      <MemoryRouter>
        <Download />
      </MemoryRouter>,
    );

    const unavailableButtons = screen.getAllByRole("button", { name: /Unavailable/i });
    expect(unavailableButtons).toHaveLength(2);
    expect(screen.getByText("Windows (.exe)")).toBeInTheDocument();
    expect(screen.getByText("macOS (.dmg)")).toBeInTheDocument();

    unavailableButtons.forEach((button) => {
      expect(button).toBeDisabled();
    });

    expect(screen.getByRole("link", { name: "Browse latest release assets on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/tritrk/PressInsert/releases/latest",
    );
  });
});
