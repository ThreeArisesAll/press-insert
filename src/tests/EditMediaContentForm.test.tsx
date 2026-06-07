import { asContentId, asLibraryId } from "../types";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "./testUtils";
import { EditMediaContentForm } from "../components/modals/shared/EditMediaContentForm";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => path }));

describe("EditMediaContentForm", () => {
  const createInputRef = () => ({ current: document.createElement("input") });

  it("renders upload label for image kind when no preview", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="image"
        contentId={asContentId(1)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={false}
        previewSrc=""
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Image"
        ariaLabel="Image preview"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(screen.getByText("Upload Image")).toBeInTheDocument();
  });

  it("renders preview trigger when hasPreview is true for image", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="image"
        contentId={asContentId(1)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={true}
        previewSrc="/img/photo.png"
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Image"
        ariaLabel="Image preview"
        imgAlt="Image preview"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(screen.getByAltText("Image preview")).toBeInTheDocument();
  });

  it("renders video preview with test id", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="video"
        contentId={asContentId(2)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={true}
        previewSrc="/vid/clip.mp4"
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Video"
        ariaLabel="Video preview"
        testId="edit-video-thumbnail-play-icon"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(screen.getByTestId("edit-video-thumbnail-play-icon")).toBeInTheDocument();
  });

  it("renders audio preview with test id", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="audio"
        contentId={asContentId(3)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={true}
        previewSrc="/aud/song.mp3"
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Audio"
        ariaLabel="Audio preview"
        testId="edit-audio-thumbnail-play-icon"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(screen.getByTestId("edit-audio-thumbnail-play-icon")).toBeInTheDocument();
  });

  it("renders note input with value", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="image"
        contentId={asContentId(1)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={false}
        previewSrc=""
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Image"
        ariaLabel="Image preview"
        noteValue="my note"
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(screen.getByPlaceholderText("Add a note...")).toHaveValue("my note");
  });

  it("renders error message when error prop is provided", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="image"
        contentId={asContentId(1)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={false}
        previewSrc=""
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Image"
        ariaLabel="Image preview"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
        error="File too large"
      />,
    );
    expect(screen.getByText("File too large")).toBeInTheDocument();
  });

  it("renders change button aria label when provided", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="video"
        contentId={asContentId(2)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={true}
        previewSrc="/vid/clip.mp4"
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Video"
        changeButtonAriaLabel="Click to replace"
        ariaLabel="Video preview"
        testId="edit-video-thumbnail-play-icon"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(screen.getByRole("button", { name: "Click to replace" })).toBeInTheDocument();
  });

  it("uses correct input id for image kind", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="image"
        contentId={asContentId(1)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={false}
        previewSrc=""
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Image"
        ariaLabel="Image preview"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(document.getElementById("image-upload-edit")).toBeInTheDocument();
  });

  it("uses correct input id for video kind", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="video"
        contentId={asContentId(2)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={false}
        previewSrc=""
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Video"
        ariaLabel="Video preview"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(document.getElementById("video-upload-edit")).toBeInTheDocument();
  });

  it("uses correct input id for audio kind", () => {
    const ref = createInputRef();
    render(
      <EditMediaContentForm
        kind="audio"
        contentId={asContentId(3)}
        inputRef={ref}
        onFileChange={vi.fn()}
        hasPreview={false}
        previewSrc=""
        onOpenPreview={vi.fn()}
        onMediaError={vi.fn()}
        onOpenFilePicker={vi.fn()}
        uploadLabel="Upload Audio"
        ariaLabel="Audio preview"
        noteValue=""
        onNoteChange={vi.fn()}
        notePlaceholder="Add a note..."
      />,
    );
    expect(document.getElementById("audio-upload-edit")).toBeInTheDocument();
  });
});
