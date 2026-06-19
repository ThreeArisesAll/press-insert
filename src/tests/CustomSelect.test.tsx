import React, { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { Select } from "../components/ui/Select";

interface SelectOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

const defaultOptions: SelectOption[] = [
  { value: 1, label: "Library A" },
  { value: 2, label: "Library B" },
  { value: 3, label: "Library C" },
];

interface SelectHarnessProps {
  options?: SelectOption[];
  initialValue?: number | null;
  searchable?: boolean;
}

const SelectHarness: React.FC<SelectHarnessProps> = ({
  options = defaultOptions,
  initialValue = 1,
  searchable = false,
}) => {
  const [value, setValue] = useState<number | null>(initialValue);

  return (
    <Select
      id="test-custom-select"
      value={value}
      options={options}
      onChange={(nextValue) => setValue(Number(nextValue))}
      emptyLabel="No options available"
      noResultsLabel="No matching libraries."
      searchable={searchable}
      searchPlaceholder="Search..."
    />
  );
};

describe("Select", () => {
  it("selects an option by clicking", () => {
    render(<SelectHarness />);

    const combobox = screen.getByRole("combobox");
    expect(combobox).toHaveTextContent("Library A");

    fireEvent.click(combobox);
    fireEvent.mouseDown(screen.getByRole("option", { name: "Library C" }));

    expect(combobox).toHaveTextContent("Library C");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("supports keyboard navigation and confirmation", () => {
    render(<SelectHarness />);

    const combobox = screen.getByRole("combobox");
    combobox.focus();

    fireEvent.keyDown(combobox, { key: "Enter" });
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    fireEvent.keyDown(combobox, { key: "Enter" });

    expect(combobox).toHaveTextContent("Library B");
  });

  it("shows empty label and disabled state when there are no options", () => {
    render(<SelectHarness options={[]} initialValue={null} />);

    const combobox = screen.getByRole("combobox");
    expect(combobox).toHaveTextContent("No options available");
    expect(combobox).toBeDisabled();
  });

  it("filters options in searchable mode", () => {
    render(<SelectHarness searchable />);

    const combobox = screen.getByRole("combobox");
    fireEvent.click(combobox);

    const searchInput = screen.getByRole("textbox", { name: "Search..." });
    fireEvent.change(searchInput, { target: { value: "C" } });

    expect(screen.queryByRole("option", { name: "Library A" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Library B" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Library C" })).toBeInTheDocument();
  });

  it("shows no result label when searchable query has no match", () => {
    render(<SelectHarness searchable />);

    const combobox = screen.getByRole("combobox");
    fireEvent.click(combobox);

    const searchInput = screen.getByRole("textbox", { name: "Search..." });
    fireEvent.change(searchInput, { target: { value: "ZZZ" } });

    expect(screen.getByText("No matching libraries.")).toBeInTheDocument();
  });

  it("confirms filtered option by keyboard in searchable mode", () => {
    render(<SelectHarness searchable />);

    const combobox = screen.getByRole("combobox");
    fireEvent.click(combobox);

    const searchInput = screen.getByRole("textbox", { name: "Search..." });
    fireEvent.change(searchInput, { target: { value: "C" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    expect(combobox).toHaveTextContent("Library C");
  });

  it("keeps hover highlight stable when parent re-renders with new options reference", () => {
    function UnstableOptionsHarness() {
      const [value, setValue] = useState<number | null>(1);
      const [tick, setTick] = useState(0);
      const options = defaultOptions.map((option) => ({ ...option, label: `${option.label} ${tick}` }));

      return (
        <>
          <button type="button" onClick={() => setTick((current) => current + 1)}>
            Tick
          </button>
          <Select
            id="test-unstable-select"
            value={value}
            options={options}
            onChange={(nextValue) => setValue(Number(nextValue))}
            emptyLabel="No options available"
            noResultsLabel="No matching libraries."
          />
        </>
      );
    }

    render(<UnstableOptionsHarness />);

    const combobox = screen.getByRole("combobox");
    fireEvent.click(combobox);

    const optionB = screen.getByRole("option", { name: "Library B 0" });
    fireEvent.mouseEnter(optionB);
    expect(optionB).toHaveClass("bg-primary");

    fireEvent.click(screen.getByRole("button", { name: "Tick" }));

    expect(screen.getByRole("option", { name: "Library B 1" })).toHaveClass("bg-primary");
  });
});
