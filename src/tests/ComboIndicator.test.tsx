import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ComponentProps } from "react";
import { ComboIndicator } from "../components/ComboIndicator";

const buildProps = (
  overrides: Partial<ComponentProps<typeof ComboIndicator>> = {}
): ComponentProps<typeof ComboIndicator> => ({
  comboState: "combo-input",
  selectedIds: [1],
  comboItems: [],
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
});
