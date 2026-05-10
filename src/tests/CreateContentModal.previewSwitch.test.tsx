import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { CreateContentModal } from "../components/modals/CreateContentModal";

const closeCreateContentModal = vi.fn();
const addToContentStore = vi.fn();
const setLastAddedContentId = vi.fn();
const setSelectedContentId = vi.fn();
const addToAppStore = vi.fn();

const mockModalState = {
  isCreateContentModalOpen: true,
  closeCreateContentModal,
};

const mockLibraryState = {
  selectedLibraryId: 1,
};

const mockContentState = {
  contents: [],
  createContent: addToContentStore,
  setLastAddedContentId,
  setSelectedContentId,
};

const mockAppState = {
  createContent: addToAppStore,
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mockModalState),
  useLibraryStore: vi.fn((selector?: (state: typeof mockLibraryState) => unknown) =>
    selector ? selector(mockLibraryState) : mockLibraryState
  ),
  useContentStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) =>
    selector ? selector(mockContentState) : mockContentState
  ),
  useAppStore: vi.fn((selector?: (state: typeof mockAppState) => unknown) =>
    selector ? selector(mockAppState) : mockAppState
  ),
}));

describe("CreateContentModal image preview switching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockModalState.isCreateContentModalOpen = true;
    mockLibraryState.selectedLibraryId = 1;
    mockContentState.contents = [];

    vi.spyOn(URL, "createObjectURL").mockImplementation((file: File | Blob) => {
      return `blob:${(file as File).name ?? "preview"}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps note image preview valid after switching to image tab and selecting an image", async () => {
    render(<CreateContentModal />);

    const noteInput = document.getElementById("note-image-upload") as HTMLInputElement;
    expect(noteInput).toBeTruthy();

    const noteFile = new File(["note"], "note.png", { type: "image/png" });
    fireEvent.change(noteInput, { target: { files: [noteFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Image" }));

    const imageInput = document.getElementById("image-upload") as HTMLInputElement;
    expect(imageInput).toBeTruthy();

    const imageFile = new File(["image"], "image.png", { type: "image/png" });
    fireEvent.change(imageInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith("blob:note.png");

    fireEvent.click(screen.getByRole("button", { name: "Text" }));

    const notePreview = await screen.findByAltText("Image preview");
    expect(notePreview).toHaveAttribute("src", "blob:note.png");
  });

  it("keeps main image preview valid after switching to text tab and selecting a note image", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Image" }));

    const imageInput = document.getElementById("image-upload") as HTMLInputElement;
    expect(imageInput).toBeTruthy();

    const imageFile = new File(["image"], "main.png", { type: "image/png" });
    fireEvent.change(imageInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Text" }));

    const noteInput = document.getElementById("note-image-upload") as HTMLInputElement;
    expect(noteInput).toBeTruthy();

    const noteFile = new File(["note"], "note2.png", { type: "image/png" });
    fireEvent.change(noteInput, { target: { files: [noteFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith("blob:main.png");

    fireEvent.click(screen.getByRole("button", { name: "Image" }));

    const imagePreview = await screen.findByAltText("Image preview");
    expect(imagePreview).toHaveAttribute("src", "blob:main.png");
  });

  it("opens image preview dialog when clicking selected image", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Image" }));

    const imageInput = document.getElementById("image-upload") as HTMLInputElement;
    expect(imageInput).toBeTruthy();

    const imageFile = new File(["image"], "previewable.png", { type: "image/png" });
    fireEvent.change(imageInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to preview image" }));

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewImage = screen.getByRole("img", { name: "Image preview" });
    expect(previewImage).toHaveAttribute("src", "blob:previewable.png");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });
  });

  it("closes image preview dialog when clicking blank area", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Image" }));

    const imageInput = document.getElementById("image-upload") as HTMLInputElement;
    expect(imageInput).toBeTruthy();

    const imageFile = new File(["image"], "blank-close.png", { type: "image/png" });
    fireEvent.change(imageInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to preview image" }));

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    fireEvent.click(previewDialog);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });
  });

  it("uses separate actions for note image preview and note image replacement", async () => {
    render(<CreateContentModal />);

    const noteInput = document.getElementById("note-image-upload") as HTMLInputElement;
    expect(noteInput).toBeTruthy();

    const noteFile = new File(["note"], "note-preview.png", { type: "image/png" });
    fireEvent.change(noteInput, { target: { files: [noteFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    const noteInputClickSpy = vi.spyOn(noteInput, "click");
    fireEvent.click(screen.getByRole("button", { name: "Click to preview image" }));
    expect(noteInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to change" }));
    expect(noteInputClickSpy).toHaveBeenCalledTimes(1);
  });

  it("shows and clears the Remove action for text note image and closes preview dialog", async () => {
    render(<CreateContentModal />);

    const noteInput = document.getElementById("note-image-upload") as HTMLInputElement;
    expect(noteInput).toBeTruthy();
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();

    const noteFile = new File(["note"], "note-remove.png", { type: "image/png" });
    fireEvent.change(noteInput, { target: { files: [noteFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Click to preview image" }));
    expect(await screen.findByRole("dialog", { name: "Image Preview" })).toBeInTheDocument();

    fireEvent.click(screen.getByText("Remove", { selector: "button" }));

    await waitFor(() => {
      expect(screen.queryByAltText("Image preview")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });
    expect(noteInput.value).toBe("");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:note-remove.png");
  });

  it("uses separate actions for video preview playback and video replacement", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Video" }));

    const videoInput = document.getElementById("video-upload") as HTMLInputElement;
    expect(videoInput).toBeTruthy();

    const videoFile = new File(["video"], "clip-preview.mp4", { type: "video/mp4" });
    fireEvent.change(videoInput, { target: { files: [videoFile] } });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Video preview" })).toBeInTheDocument();
    });
    expect(screen.getByTestId("create-video-thumbnail-play-icon")).toBeInTheDocument();

    const videoInputClickSpy = vi.spyOn(videoInput, "click");

    fireEvent.click(screen.getByRole("button", { name: "Video preview" }));
    expect(videoInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "Video Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewPlayer = screen.getByLabelText("Video preview player");
    expect(previewPlayer).toHaveAttribute("src", "blob:clip-preview.mp4");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Video Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to change" }));
    expect(videoInputClickSpy).toHaveBeenCalledTimes(1);
  });

  it("shows and clears the Remove action for media text notes", () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Image" }));

    const noteInput = screen.getByPlaceholderText("Add a text note (optional)");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();

    fireEvent.change(noteInput, { target: { value: "media note" } });
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(noteInput).toHaveValue("");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });

  it("autofocuses the text content field on open", () => {
    render(<CreateContentModal />);

    expect(screen.getByPlaceholderText("Enter text content...")).toHaveFocus();
  });

  it("autofocuses the note field when switching to media tabs", () => {
    render(<CreateContentModal />);

    for (const tabName of ["Image", "Video", "Audio"] as const) {
      const tabButton = screen.getByRole("button", { name: tabName });
      tabButton.focus();
      expect(tabButton).toHaveFocus();
      fireEvent.click(tabButton);
      expect(screen.getByPlaceholderText("Add a text note (optional)")).toHaveFocus();
    }
  });
});
