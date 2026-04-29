import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditContentModal } from "../components/modals/EditContentModal";
import type { Content } from "../types";

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();
const updateAppContent = vi.fn();

const mockModalState = {
  isEditContentModalOpen: true,
  closeEditContentModal,
  editingContentId: 7,
};

const mockImageContent: Content = {
  id: 7,
  rapid_id: 7,
  library_id: 1,
  content_type: "image",
  text_value: null,
  image_path: "C:/tmp/dog.png",
  video_path: null,
  note_text: "doggy",
  note_image_path: null,
  is_starred: false,
  position: 7,
  created_at: 1,
  updated_at: 1,
};

const mockTextContent: Content = {
  id: 8,
  rapid_id: 8,
  library_id: 1,
  content_type: "text",
  text_value: "hello",
  image_path: null,
  video_path: null,
  note_text: null,
  note_image_path: "C:/tmp/note-dog.png",
  is_starred: false,
  position: 8,
  created_at: 1,
  updated_at: 1,
};

const mockVideoContent: Content = {
  id: 9,
  rapid_id: 9,
  library_id: 1,
  content_type: "video",
  text_value: null,
  image_path: null,
  video_path: "C:/tmp/video-edit-preview.mp4",
  note_text: "video note",
  note_image_path: null,
  is_starred: false,
  position: 9,
  created_at: 1,
  updated_at: 1,
};

const mockContentState = {
  contents: [mockImageContent, mockTextContent, mockVideoContent],
  updateContent,
};

const mockAppState = {
  updateContent: updateAppContent,
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mockModalState),
  useContentStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) =>
    selector ? selector(mockContentState) : mockContentState
  ),
  useAppStore: vi.fn((selector?: (state: typeof mockAppState) => unknown) =>
    selector ? selector(mockAppState) : mockAppState
  ),
}));

describe("EditContentModal image preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockModalState.isEditContentModalOpen = true;
    mockModalState.editingContentId = 7;
    mockContentState.contents = [
      { ...mockImageContent },
      { ...mockTextContent },
      { ...mockVideoContent },
    ];
  });

  it("opens image preview dialog when clicking the thumbnail", async () => {
    render(<EditContentModal />);

    await waitFor(() => {
      expect(screen.getByAltText("Preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open image preview" }));

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewImage = screen.getByRole("img", { name: "Image preview" });
    expect(previewImage).toHaveAttribute("src", "C:/tmp/dog.png");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });
  });

  it("uses separate actions for note image preview and note image replacement", async () => {
    mockModalState.editingContentId = 8;
    render(<EditContentModal />);

    await waitFor(() => {
      expect(screen.getByAltText("Note preview")).toBeInTheDocument();
    });

    const noteInput = document.getElementById("note-image-upload-edit") as HTMLInputElement;
    expect(noteInput).toBeTruthy();
    const noteInputClickSpy = vi.spyOn(noteInput, "click");

    fireEvent.click(screen.getByRole("button", { name: "Open note image preview" }));
    expect(noteInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewImage = screen.getByRole("img", { name: "Image preview" });
    expect(previewImage).toHaveAttribute("src", "C:/tmp/note-dog.png");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to change" }));
    expect(noteInputClickSpy).toHaveBeenCalledTimes(1);
  });

  it("uses separate actions for video preview playback and video replacement", async () => {
    mockModalState.editingContentId = 9;
    render(<EditContentModal />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open video preview" })).toBeInTheDocument();
    });
    expect(screen.getByTestId("edit-video-thumbnail-play-icon")).toBeInTheDocument();

    const videoInput = document.getElementById("video-upload-edit") as HTMLInputElement;
    expect(videoInput).toBeTruthy();
    const videoInputClickSpy = vi.spyOn(videoInput, "click");

    fireEvent.click(screen.getByRole("button", { name: "Open video preview" }));
    expect(videoInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "Video Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewPlayer = screen.getByLabelText("Video preview player");
    expect(previewPlayer).toHaveAttribute("src", "C:/tmp/video-edit-preview.mp4");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Video Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to change video" }));
    expect(videoInputClickSpy).toHaveBeenCalledTimes(1);
  });

  it("shows and clears the Remove action for existing media text notes", () => {
    render(<EditContentModal />);

    const noteInput = screen.getByPlaceholderText("Enter text note...");
    expect(noteInput).toHaveValue("doggy");
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(noteInput).toHaveValue("");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });
});
