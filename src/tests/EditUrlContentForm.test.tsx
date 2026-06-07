import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { EditUrlContentForm } from "../components/modals/shared/EditUrlContentForm";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => path }));

describe("EditUrlContentForm", () => {
  const defaultProps = {
    urlValue: "https://example.com",
    onUrlValueChange: vi.fn(),
    thumbnailPath: "",
    onThumbnailPathChange: vi.fn(),
    isFetchingThumbnail: false,
    onFetchThumbnail: vi.fn(),
    onThumbnailSelect: vi.fn(),
    onOpenImagePreview: vi.fn(),
    noteText: "",
    onNoteTextChange: vi.fn(),
    showNoteTruncationWarning: false,
    noteTruncationWarning: null,
    urlLabel: "URL",
    urlPlaceholder: "Enter URL...",
    fetchThumbnailLabel: "Fetch thumbnail",
    thumbnailPreviewLabel: "Thumbnail preview",
    changeFileLabel: "Change file",
  };

  it("renders URL input with value", () => {
    render(<EditUrlContentForm {...defaultProps} />);
    expect(screen.getByPlaceholderText("Enter URL...")).toHaveValue("https://example.com");
  });

  it("calls onUrlValueChange when URL is typed", () => {
    const onChange = vi.fn();
    render(<EditUrlContentForm {...defaultProps} onUrlValueChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText("Enter URL..."), { target: { value: "https://new.com" } });
    expect(onChange).toHaveBeenCalledWith("https://new.com");
  });

  it("renders fetch thumbnail button", () => {
    render(<EditUrlContentForm {...defaultProps} />);
    expect(screen.getByLabelText("Fetch thumbnail")).toBeInTheDocument();
  });

  it("disables fetch thumbnail button when URL is invalid", () => {
    render(<EditUrlContentForm {...defaultProps} urlValue="not-a-url" />);
    expect(screen.getByLabelText("Fetch thumbnail")).toBeDisabled();
  });

  it("disables fetch thumbnail button when fetching", () => {
    render(<EditUrlContentForm {...defaultProps} isFetchingThumbnail={true} />);
    expect(screen.getByLabelText("Fetch thumbnail")).toBeDisabled();
  });

  it("renders note input", () => {
    render(<EditUrlContentForm {...defaultProps} noteText="my note" />);
    expect(screen.getByPlaceholderText("Add a note...")).toHaveValue("my note");
  });

  it("shows note truncation warning when enabled", () => {
    render(
      <EditUrlContentForm {...defaultProps} showNoteTruncationWarning={true} noteTruncationWarning="Note too long" />,
    );
    expect(screen.getByText("Note too long")).toBeInTheDocument();
  });

  it("renders thumbnail image when thumbnailPath is provided", () => {
    render(<EditUrlContentForm {...defaultProps} thumbnailPath="/thumb/example.jpg" />);
    expect(screen.getByAltText("Thumbnail preview")).toBeInTheDocument();
  });

  it("does not render thumbnail when thumbnailPath is empty", () => {
    render(<EditUrlContentForm {...defaultProps} thumbnailPath="" />);
    expect(screen.queryByAltText("Thumbnail preview")).not.toBeInTheDocument();
  });

  it("renders change file button when thumbnail exists", () => {
    render(<EditUrlContentForm {...defaultProps} thumbnailPath="/thumb/example.jpg" />);
    expect(screen.getByText("Change file")).toBeInTheDocument();
  });

  it("calls onFetchThumbnail when fetch button is clicked", () => {
    const onFetch = vi.fn();
    render(<EditUrlContentForm {...defaultProps} onFetchThumbnail={onFetch} />);
    fireEvent.click(screen.getByLabelText("Fetch thumbnail"));
    expect(onFetch).toHaveBeenCalledTimes(1);
  });

  it("shows URL label", () => {
    render(<EditUrlContentForm {...defaultProps} />);
    expect(screen.getByText("URL")).toBeInTheDocument();
  });
});
