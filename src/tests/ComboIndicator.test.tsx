import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ComponentProps } from "react";
import { ComboIndicator } from "../components/ComboIndicator";

const buildProps = (
  overrides: Partial<ComponentProps<typeof ComboIndicator>> = {}
): ComponentProps<typeof ComboIndicator> => ({
  comboState: "combo-input",
  selectedIds: [1],
  previewText: "",
  error: null,
  isInserting: false,
  imageCount: 0,
  currentIdBuffer: "",
  ...overrides,
});

describe("ComboIndicator", () => {
  it("closes when clicking blank backdrop area", () => {
    const cancel = vi.fn();

    render(<ComboIndicator {...buildProps({ cancel })} />);

    fireEvent.click(screen.getByTestId("combo-indicator-backdrop"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("does not close when clicking indicator card content", () => {
    const cancel = vi.fn();

    render(<ComboIndicator {...buildProps({ cancel })} />);

    fireEvent.click(screen.getByText("Combo Insert"));
    expect(cancel).not.toHaveBeenCalled();
  });

  it("shows preview while a pending display ID is being typed", () => {
    render(<ComboIndicator {...buildProps({ previewText: "Alpha" })} />);

    expect(screen.getByText("Combined Preview")).toBeInTheDocument();
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("keeps a trailing separator visible after confirming an ID", () => {
    render(<ComboIndicator {...buildProps()} />);

    expect(screen.getByText("1 +")).toBeInTheDocument();
  });

  it("shows the current invalid buffer when validation fails", () => {
    render(
      <ComboIndicator
        {...buildProps({
          selectedIds: [],
          currentIdBuffer: "888",
          error: "Content not found",
        })}
      />
    );

    expect(screen.getByText("888")).toBeInTheDocument();
    expect(screen.queryByText("Type a Display ID to start")).not.toBeInTheDocument();
  });

  it("keeps the current invalid buffer in the expression when confirmed items already exist", () => {
    render(
      <ComboIndicator
        {...buildProps({
          selectedIds: [20],
          currentIdBuffer: "888",
          error: "Content not found",
        })}
      />
    );

    expect(screen.getByText("20 + 888")).toBeInTheDocument();
  });

  it("does not allow backdrop cancellation while inserting", () => {
    const cancel = vi.fn();

    render(<ComboIndicator {...buildProps({ comboState: "insert", isInserting: true, cancel })} />);

    fireEvent.click(screen.getByTestId("combo-indicator-backdrop"));

    expect(cancel).not.toHaveBeenCalled();
    expect(screen.queryByText("CANCEL")).not.toBeInTheDocument();
  });

  it("removes transition classes when showAnimation is false", () => {
    render(<ComboIndicator {...buildProps({ showAnimation: false })} />);

    const backdrop = screen.getByTestId("combo-indicator-backdrop");
    const indicator = screen.getByRole("status");

    expect(backdrop).toHaveClass("transition-none");
    expect(backdrop).not.toHaveClass("transition-opacity", "duration-200", "transition-safe");
    expect(indicator).toHaveClass("w-screen", "transition-none");
    expect(indicator).not.toHaveAttribute("style");
    expect(indicator).not.toHaveClass("transition-all", "duration-200", "transition-safe");
  });
});
