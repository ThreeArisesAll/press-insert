import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { TextareaWithExpandButton } from "../components/modals/shared/TextareaWithExpandButton";

const mockOpenFullTextEditorModal = vi.fn();

vi.mock("../store", () => ({
  useModalStore: (selector: (state: Record<string, unknown>) => unknown) => {
    const state = {
      openFullTextEditorModal: mockOpenFullTextEditorModal,
      longTextEditValue: "",
      isFullTextEditorModalOpen: false,
    };
    return selector(state);
  },
}));

describe("TextareaWithExpandButton", () => {
  it("renders a textarea with the provided value", () => {
    render(<TextareaWithExpandButton value="Hello world" onChange={vi.fn()} source="create" />);

    expect(screen.getByDisplayValue("Hello world")).toBeInTheDocument();
  });

  it("renders a textarea with placeholder", () => {
    render(<TextareaWithExpandButton value="" onChange={vi.fn()} source="create" placeholder="Type something..." />);

    expect(screen.getByPlaceholderText("Type something...")).toBeInTheDocument();
  });

  it("calls onChange when textarea value changes", () => {
    const onChange = vi.fn();
    render(<TextareaWithExpandButton value="" onChange={onChange} source="create" />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "new text" } });

    expect(onChange).toHaveBeenCalledWith("new text");
  });

  it("renders the expand button", () => {
    render(<TextareaWithExpandButton value="" onChange={vi.fn()} source="create" />);

    expect(screen.getByRole("button", { name: /edit in full text editor/i })).toBeInTheDocument();
  });

  it("calls openFullTextEditorModal when expand button is clicked", () => {
    render(<TextareaWithExpandButton value="some text" onChange={vi.fn()} source="edit" placeholder="Enter text" />);

    fireEvent.click(screen.getByRole("button", { name: /edit in full text editor/i }));

    expect(mockOpenFullTextEditorModal).toHaveBeenCalledWith("some text", "edit", "Enter text");
  });
});
