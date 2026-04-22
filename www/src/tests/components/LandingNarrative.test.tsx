import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import PainPoints from "@/components/PainPoints";
import UseCases from "@/components/UseCases";

vi.mock("@/lib/landingMotion", () => ({
  landingRevealProps: () => ({}),
}));

describe("Landing narrative", () => {
  it("explains Rapid ID as the retrieval model in pain points", () => {
    render(<PainPoints />);

    expect(
      screen.getByText(/stable Rapid IDs matter: they turn retrieval into a repeatable step/i)
    ).toBeInTheDocument();
  });

  it("positions Rapid ID around precise retrieval in use cases", () => {
    render(<UseCases />);

    expect(
      screen.getByText(/Rapid IDs pay off most when people need the right block quickly/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Rapid retrieval")).toBeInTheDocument();
    expect(screen.getByText("Approved wording")).toBeInTheDocument();
  });
});
