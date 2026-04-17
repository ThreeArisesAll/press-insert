import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { InputIndicator } from "../components/InputIndicator";
import type { LocateResult } from "../hooks/useQuickInsert";

const buildLocateResult = (
  overrides: Partial<LocateResult & { cancel?: () => void }> = {}
): LocateResult & { cancel?: () => void } => ({
  state: "inputting",
  inputBuffer: "12",
  matchedContent: null,
  isInvalid: false,
  ...overrides,
});

describe("InputIndicator", () => {
  it("closes when clicking blank backdrop area", () => {
    const cancel = vi.fn();

    render(<InputIndicator locateResult={buildLocateResult({ cancel })} contents={[]} />);

    fireEvent.click(screen.getByTestId("input-indicator-backdrop"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("does not close when clicking indicator card content", () => {
    const cancel = vi.fn();

    render(<InputIndicator locateResult={buildLocateResult({ cancel })} contents={[]} />);

    fireEvent.click(screen.getByText("Quick Insert"));
    expect(cancel).not.toHaveBeenCalled();
  });

  it("shows Backspace delete hint with other quick insert shortcuts", () => {
    render(<InputIndicator locateResult={buildLocateResult()} contents={[]} />);

    expect(screen.getByText("Backspace")).toBeInTheDocument();
    expect(screen.getByText("DELETE")).toBeInTheDocument();
    expect(screen.getByText("Esc")).toBeInTheDocument();
    expect(screen.getByText("Enter")).toBeInTheDocument();
  });
});
