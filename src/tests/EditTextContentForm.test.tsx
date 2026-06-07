import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { EditTextContentForm } from "../components/modals/shared/EditTextContentForm";

describe("EditTextContentForm", () => {
  const defaultProps = {
    textContent: "hello world",
    onTextContentChange: vi.fn(),
    noteText: "a note",
    onNoteTextChange: vi.fn(),
    showTextTruncationWarning: false,
    showNoteTruncationWarning: false,
    textPlaceholder: "Enter text content...",
    textTruncationWarning: "Text is too long",
    noteTruncationWarning: "Note is too long",
  };

  it("renders textarea with text content", () => {
    render(<EditTextContentForm {...defaultProps} />);
    expect(screen.getByPlaceholderText("Enter text content...")).toHaveValue("hello world");
  });

  it("renders note input with note text", () => {
    render(<EditTextContentForm {...defaultProps} />);
    expect(screen.getByPlaceholderText("Add a note...")).toHaveValue("a note");
  });

  it("calls onTextContentChange when text is typed", () => {
    const onChange = vi.fn();
    render(<EditTextContentForm {...defaultProps} onTextContentChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText("Enter text content..."), { target: { value: "new text" } });
    expect(onChange).toHaveBeenCalledWith("new text");
  });

  it("calls onNoteTextChange when note is typed", () => {
    const onChange = vi.fn();
    render(<EditTextContentForm {...defaultProps} onNoteTextChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText("Add a note..."), { target: { value: "new note" } });
    expect(onChange).toHaveBeenCalledWith("new note");
  });

  it("shows text truncation warning when enabled", () => {
    render(<EditTextContentForm {...defaultProps} showTextTruncationWarning={true} />);
    expect(screen.getByText("Text is too long")).toBeInTheDocument();
  });

  it("hides text truncation warning when disabled", () => {
    render(<EditTextContentForm {...defaultProps} showTextTruncationWarning={false} />);
    expect(screen.queryByText("Text is too long")).not.toBeInTheDocument();
  });

  it("passes note truncation warning to NoteInput", () => {
    render(<EditTextContentForm {...defaultProps} showNoteTruncationWarning={true} />);
    expect(screen.getByText("Note is too long")).toBeInTheDocument();
  });

  it("does not show note truncation warning when disabled", () => {
    render(<EditTextContentForm {...defaultProps} showNoteTruncationWarning={false} />);
    expect(screen.queryByText("Note is too long")).not.toBeInTheDocument();
  });
});
