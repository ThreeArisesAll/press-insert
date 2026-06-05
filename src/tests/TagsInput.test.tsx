import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { TagsInput } from "../components/modals/shared/TagsInput";

describe("TagsInput", () => {
  it("renders the custom label and placeholder", () => {
    render(<TagsInput value="" onChange={() => {}} label="My tags" placeholder="Add tags" />);
    expect(screen.getByText("My tags")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Add tags")).toBeInTheDocument();
  });

  it("uses localised 'common.remove' by default", () => {
    render(<TagsInput value="hello" onChange={() => {}} label="tags" placeholder="p" />);
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();
  });

  it("uses the custom remove label when provided", () => {
    render(<TagsInput value="hello" onChange={() => {}} label="tags" placeholder="p" removeLabel="Delete" />);
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("hides Remove when the value is empty", () => {
    render(<TagsInput value="" onChange={() => {}} label="tags" placeholder="p" />);
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });

  it("calls onChange with empty string when Remove is clicked", () => {
    const onChange = vi.fn();
    render(<TagsInput value="a,b" onChange={onChange} label="tags" placeholder="p" />);
    fireEvent.click(screen.getByRole("button", { name: /remove/i }));
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("propagates input changes to onChange", () => {
    const onChange = vi.fn();
    render(<TagsInput value="" onChange={onChange} label="tags" placeholder="Add" />);
    fireEvent.change(screen.getByPlaceholderText("Add"), { target: { value: "a, b" } });
    expect(onChange).toHaveBeenCalledWith("a, b");
  });

  it("renders the warning text when provided", () => {
    render(<TagsInput value="a" onChange={() => {}} label="tags" placeholder="p" warning="truncated" />);
    expect(screen.getByText("truncated")).toBeInTheDocument();
  });
});
