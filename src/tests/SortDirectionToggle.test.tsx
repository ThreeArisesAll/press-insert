import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import type { SortDirection } from "../utils/contentReorder";
import { SortDirectionToggle } from "../components/ContentList/SortDirectionToggle";

interface SortDirectionToggleHarnessProps {
  initialDirection?: SortDirection;
  disabled?: boolean;
}

const SortDirectionToggleHarness: React.FC<SortDirectionToggleHarnessProps> = ({
  initialDirection = "asc",
  disabled = false,
}) => {
  const [direction, setDirection] = useState<SortDirection>(initialDirection);

  return <SortDirectionToggle direction={direction} onChange={setDirection} disabled={disabled} />;
};

describe("SortDirectionToggle", () => {
  it("renders with initial asc direction", () => {
    render(<SortDirectionToggleHarness initialDirection="asc" />);

    expect(screen.getByTestId("sort-direction-toggle")).toBeInTheDocument();
  });

  it("renders with initial desc direction", () => {
    render(<SortDirectionToggleHarness initialDirection="desc" />);

    expect(screen.getByTestId("sort-direction-toggle")).toBeInTheDocument();
  });

  it("toggles from asc to desc when clicked", () => {
    const onChange = vi.fn();

    render(<SortDirectionToggle direction="asc" onChange={onChange} />);

    fireEvent.click(screen.getByTestId("sort-direction-toggle"));

    expect(onChange).toHaveBeenCalledWith("desc");
  });

  it("toggles from desc to asc when clicked", () => {
    const onChange = vi.fn();

    render(<SortDirectionToggle direction="desc" onChange={onChange} />);

    fireEvent.click(screen.getByTestId("sort-direction-toggle"));

    expect(onChange).toHaveBeenCalledWith("asc");
  });

  it("is disabled when disabled prop is true", () => {
    const onChange = vi.fn();

    render(<SortDirectionToggle direction="asc" onChange={onChange} disabled={true} />);

    const toggle = screen.getByTestId("sort-direction-toggle");
    expect(toggle).toBeDisabled();

    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });
});
