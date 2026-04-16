import React, { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CustomSelect, type CustomSelectOption } from "../components/CustomSelect";

const defaultOptions: CustomSelectOption[] = [
  { value: 1, label: "Library A" },
  { value: 2, label: "Library B" },
  { value: 3, label: "Library C" },
];

interface SelectHarnessProps {
  options?: CustomSelectOption[];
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
    <CustomSelect
      id="test-custom-select"
      value={value}
      options={options}
      onChange={(nextValue) => setValue(Number(nextValue))}
      emptyLabel="No options available"
      noResultsLabel="No matching library."
      searchable={searchable}
      searchPlaceholder="Search libraries..."
    />
  );
};

describe("CustomSelect", () => {
  it("selects an option by clicking", () => {
    render(<SelectHarness />);

    const combobox = screen.getByRole("combobox");
    expect(combobox).toHaveTextContent("Library A");

    fireEvent.click(combobox);
    fireEvent.click(screen.getByRole("option", { name: "Library C" }));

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

    const searchInput = screen.getByRole("textbox", { name: "Search libraries..." });
    fireEvent.change(searchInput, { target: { value: "C" } });

    expect(screen.queryByRole("option", { name: "Library A" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Library B" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Library C" })).toBeInTheDocument();
  });

  it("shows no result label when searchable query has no match", () => {
    render(<SelectHarness searchable />);

    const combobox = screen.getByRole("combobox");
    fireEvent.click(combobox);

    const searchInput = screen.getByRole("textbox", { name: "Search libraries..." });
    fireEvent.change(searchInput, { target: { value: "ZZZ" } });

    expect(screen.getByText("No matching library.")).toBeInTheDocument();
  });

  it("confirms filtered option by keyboard in searchable mode", () => {
    render(<SelectHarness searchable />);

    const combobox = screen.getByRole("combobox");
    fireEvent.click(combobox);

    const searchInput = screen.getByRole("textbox", { name: "Search libraries..." });
    fireEvent.change(searchInput, { target: { value: "C" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    expect(combobox).toHaveTextContent("Library C");
  });
});
