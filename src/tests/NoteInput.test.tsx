import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { NoteInput } from "../components/modals/shared/NoteInput";

describe("NoteInput", () => {
  it("renders the localised label and placeholder", () => {
    render(<NoteInput value="" onChange={() => {}} />);

    expect(screen.getByText("Note (Optional)")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Add a note...")).toBeInTheDocument();
  });

  it("hides the Remove button when the value is empty and shows it when not", () => {
    const onChange = vi.fn();
    const { rerender } = render(<NoteInput value="" onChange={onChange} />);

    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();

    rerender(<NoteInput value="hello" onChange={onChange} />);
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();
  });

  it("calls onChange with empty string when Remove is clicked", () => {
    const onChange = vi.fn();
    render(<NoteInput value="hello" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(onChange).toHaveBeenCalledWith("");
  });

  it("propagates input changes to onChange", () => {
    const onChange = vi.fn();
    render(<NoteInput value="" onChange={onChange} />);

    fireEvent.change(screen.getByPlaceholderText("Add a note..."), { target: { value: "abc" } });

    expect(onChange).toHaveBeenCalledWith("abc");
  });

  it("renders the warning text when provided", () => {
    render(<NoteInput value="hello" onChange={() => {}} warning="too long" />);
    expect(screen.getByText("too long")).toBeInTheDocument();
  });

  it("uses the supplied placeholder when provided", () => {
    render(<NoteInput value="" onChange={() => {}} placeholder="my placeholder" />);
    expect(screen.getByPlaceholderText("my placeholder")).toBeInTheDocument();
  });

  it("treats whitespace-only values as empty for the Remove button", () => {
    const { rerender } = render(<NoteInput value="   " onChange={() => {}} />);
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
    rerender(<NoteInput value="x" onChange={() => {}} />);
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();
  });
});
