import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { MediaContentField } from "../components/modals/shared/ContentMediaFields";

const defaultProps = {
  inputId: "file-input",
  inputRef: React.createRef<HTMLInputElement>(),
  accept: "image/*",
  onFileChange: vi.fn(),
  hasPreview: false,
  renderPreviewTrigger: () => <div data-testid="preview-trigger" />,
  onOpenFilePicker: vi.fn(),
  uploadLabel: "Upload Image",
  noteValue: "",
  onNoteChange: vi.fn(),
  notePlaceholder: "Add a note...",
};

describe("MediaContentField", () => {
  it("renders the upload label when no preview", () => {
    render(<MediaContentField {...defaultProps} />);

    expect(screen.getByText("Upload Image")).toBeInTheDocument();
  });

  it("renders the note input with placeholder", () => {
    render(<MediaContentField {...defaultProps} />);

    expect(screen.getByPlaceholderText("Add a note...")).toBeInTheDocument();
  });

  it("renders the note input with current value", () => {
    render(<MediaContentField {...defaultProps} noteValue="My note text" />);

    const input = screen.getByDisplayValue("My note text");
    expect(input).toBeInTheDocument();
  });

  it("calls onNoteChange when note input value changes", () => {
    const onNoteChange = vi.fn();
    render(<MediaContentField {...defaultProps} onNoteChange={onNoteChange} />);

    fireEvent.change(screen.getByPlaceholderText("Add a note..."), { target: { value: "new note" } });

    expect(onNoteChange).toHaveBeenCalledWith("new note");
  });

  it("renders preview trigger and change button when hasPreview is true", () => {
    render(<MediaContentField {...defaultProps} hasPreview={true} />);

    expect(screen.getByTestId("preview-trigger")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /click to replace/i })).toBeInTheDocument();
  });
});
