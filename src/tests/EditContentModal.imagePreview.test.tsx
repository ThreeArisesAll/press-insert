import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();
const updateContent = vi.fn();

let mockEditingContentId: number = 7;

const mockModalStoreState = {
  openModals: new Map([["editContent", { isOpen: true, params: { contentId: 7 } }]]),
  isModalOpen: (id: string) => id === "editContent",
  getModalParams: (id: string) => (id === "editContent" ? { contentId: mockEditingContentId } : undefined),
  closeModal,
  openModal: vi.fn(),
  isAnyModalOpen: () => true,
  updateModalParams: vi.fn(),
  closeAllModals: vi.fn(),
  registerExternalDialog: vi.fn(),
  unregisterExternalDialog: vi.fn(),
  externalDialogOpenCount: 0,
};

const mockImageContent = createContent({
  id: asContentId(7),
  content_type: "image",
  text_value: null,
  image_path: "C:/tmp/dog.png",
  note_text: "doggy",
  position: 7,
});

const mockTextContent = createContent({ id: asContentId(8), text_value: "hello", position: 8 });

const mockVideoContent = createContent({
  id: asContentId(9),
  content_type: "video",
  text_value: null,
  video_path: "C:/tmp/video-edit-preview.mp4",
  note_text: "video note",
  position: 9,
});

const mockContentState = { contents: [mockImageContent, mockTextContent, mockVideoContent], updateContent };

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: any) => unknown) =>
    selector ? selector(mockModalStoreState) : mockModalStoreState,
  ),
  useContentDataStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) =>
    selector ? selector(mockContentState) : mockContentState,
  ),
  useNotificationStore: vi.fn((selector?: (state: any) => unknown) =>
    selector ? selector({ enqueue: vi.fn() }) : { enqueue: vi.fn() },
  ),
}));

describe("EditContentModal image preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEditingContentId = 7;
    mockContentState.contents = [{ ...mockImageContent }, { ...mockTextContent }, { ...mockVideoContent }];
  });

  it("opens image preview dialog when clicking the thumbnail", async () => {
    render(<EditContentModal />);

    await waitFor(() => {
      expect(screen.getByAltText("Image preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Image preview" })[0]);

    const previewDialog = await screen.findByRole("dialog", { name: "Image Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewImage = screen.getByRole("img", { name: "Image preview" });
    expect(previewImage).toHaveAttribute("src", "C:/tmp/dog.png");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
    });
  });

  it("uses separate actions for video preview playback and video replacement", async () => {
    mockEditingContentId = 9;
    render(<EditContentModal />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Image preview" })).toBeInTheDocument();
    });
    expect(screen.getByTestId("edit-video-thumbnail-play-icon")).toBeInTheDocument();

    const videoInput = document.getElementById("video-upload-edit") as HTMLInputElement;
    expect(videoInput).toBeTruthy();
    const videoInputClickSpy = vi.spyOn(videoInput, "click");

    fireEvent.click(screen.getByRole("button", { name: "Image preview" }));
    expect(videoInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "Video Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewPlayer = screen.getByLabelText("Video preview player");
    expect(previewPlayer).toHaveAttribute("src", "C:/tmp/video-edit-preview.mp4");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Video Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to replace" }));
    expect(videoInputClickSpy).toHaveBeenCalledTimes(1);
  });

  it("shows and clears the Remove action for existing media text notes", () => {
    render(<EditContentModal />);

    const noteInput = screen.getByPlaceholderText("Add a note...");
    expect(noteInput).toHaveValue("doggy");
    expect(screen.getByRole("button", { name: /remove/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove/i }));

    expect(noteInput).toHaveValue("");
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });
});
