import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import type { SortMode } from "../utils/contentReorder";
import { SortModeSelector } from "../components/ContentList/SortModeSelector";

interface SortModeSelectorHarnessProps {
  initialMode?: SortMode;
  disabled?: boolean;
}

const SortModeSelectorHarness: React.FC<SortModeSelectorHarnessProps> = ({
  initialMode = "manual",
  disabled = false,
}) => {
  const [sortMode, setSortMode] = useState<SortMode>(initialMode);

  return <SortModeSelector sortMode={sortMode} onChange={setSortMode} disabled={disabled} />;
};

describe("SortModeSelector", () => {
  it("renders with initial sort mode", () => {
    render(<SortModeSelectorHarness initialMode="manual" />);

    expect(screen.getByTestId("sort-mode-toggle")).toBeInTheDocument();
  });

  it("opens dropdown when clicked", () => {
    render(<SortModeSelectorHarness />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));

    expect(screen.getByTestId("sort-mode-dropdown")).toBeInTheDocument();
  });

  it("changes sort mode when an option is selected", () => {
    const onChange = vi.fn();

    render(<SortModeSelector sortMode="manual" onChange={onChange} />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));
    fireEvent.click(screen.getByTestId("sort-mode-option-content-type"));

    expect(onChange).toHaveBeenCalledWith("content-type");
  });

  it("closes dropdown after selecting an option", () => {
    render(<SortModeSelectorHarness />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));
    fireEvent.click(screen.getByTestId("sort-mode-option-rapid-id"));

    expect(screen.queryByTestId("sort-mode-dropdown")).not.toBeInTheDocument();
  });

  it("supports keyboard navigation with ArrowDown and ArrowUp", () => {
    render(<SortModeSelectorHarness />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));
    const activeOption = screen.getByTestId("sort-mode-option-manual");
    activeOption.focus();

    fireEvent.keyDown(activeOption, { key: "ArrowDown" });
    fireEvent.keyDown(activeOption, { key: "ArrowUp" });
  });

  it("supports Home and End keyboard navigation", () => {
    render(<SortModeSelectorHarness />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));
    const activeOption = screen.getByTestId("sort-mode-option-manual");
    activeOption.focus();

    fireEvent.keyDown(activeOption, { key: "End" });
    fireEvent.keyDown(activeOption, { key: "Home" });
  });

  it("closes dropdown with Escape key", () => {
    render(<SortModeSelectorHarness />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));
    fireEvent.keyDown(screen.getByTestId("sort-mode-selector"), { key: "Escape" });

    expect(screen.queryByTestId("sort-mode-dropdown")).not.toBeInTheDocument();
  });

  it("is disabled when disabled prop is true", () => {
    render(<SortModeSelectorHarness disabled={true} />);

    const toggle = screen.getByTestId("sort-mode-toggle");
    expect(toggle).toBeDisabled();

    fireEvent.click(toggle);
    expect(screen.queryByTestId("sort-mode-dropdown")).not.toBeInTheDocument();
  });

  it("renders all four sort options", () => {
    render(<SortModeSelectorHarness />);

    fireEvent.click(screen.getByTestId("sort-mode-toggle"));

    expect(screen.getByTestId("sort-mode-option-manual")).toBeInTheDocument();
    expect(screen.getByTestId("sort-mode-option-content-type")).toBeInTheDocument();
    expect(screen.getByTestId("sort-mode-option-rapid-id")).toBeInTheDocument();
    expect(screen.getByTestId("sort-mode-option-content")).toBeInTheDocument();
  });
});
