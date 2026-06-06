import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { SegmentedControl } from "../components/modals/settings/components/SegmentedControl";

const options = [
  { value: "light" as const, label: "Light" },
  { value: "dark" as const, label: "Dark" },
  { value: "system" as const, label: "System" },
];

describe("SegmentedControl", () => {
  it("renders all option labels", () => {
    render(<SegmentedControl label="Theme" options={options} value="light" onChange={vi.fn()} />);

    expect(screen.getByText("Light")).toBeInTheDocument();
    expect(screen.getByText("Dark")).toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
  });

  it("renders the label text", () => {
    render(<SegmentedControl label="Theme" options={options} value="light" onChange={vi.fn()} />);

    expect(screen.getByText("Theme")).toBeInTheDocument();
  });

  it("renders description when provided", () => {
    render(
      <SegmentedControl
        label="Theme"
        description="Choose your appearance"
        options={options}
        value="light"
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Choose your appearance")).toBeInTheDocument();
  });

  it("highlights the selected option", () => {
    render(<SegmentedControl label="Theme" options={options} value="dark" onChange={vi.fn()} />);

    const darkButton = screen.getByRole("button", { name: "Dark" });
    expect(darkButton.className).toContain("bg-secondary");
  });

  it("calls onChange when an option is clicked", () => {
    const onChange = vi.fn();
    render(<SegmentedControl label="Theme" options={options} value="light" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "System" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("system");
  });
});
