import { asContentId, asLibraryId } from "../types";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { EditContentModal } from "../components/modals/EditContentModal";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();
const updateContent = vi.fn();
const mockDialogOpen = vi.fn().mockResolvedValue(null);

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: (...args: unknown[]) => mockDialogOpen(...args) }));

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
  content_type: "file",
  text_value: null,
  file_path: "C:/tmp/dog.png",
  note_text: "doggy",
  position: 7,
});

const mockTextContent = createContent({ id: asContentId(8), text_value: "hello", position: 8 });

const mockVideoContent = createContent({
  id: asContentId(9),
  content_type: "file",
  text_value: null,
  file_path: "C:/tmp/video-edit-preview.mp4",
  note_text: "video note",
  position: 9,
});

const mockContentState = { contents: [mockImageContent, mockTextContent, mockVideoContent], updateContent };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string) => {
    if (cmd === "check_file_exists") return Promise.resolve(true);
    return Promise.resolve(undefined);
  }),
  convertFileSrc: (path: string) => path,
}));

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
      expect(screen.getByAltText("File preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByRole("button", { name: "File preview" })[0]);

    const previewDialog = await screen.findByRole("dialog", { name: "File Preview" });
    expect(previewDialog).toBeInTheDocument();

    // The preview dialog img uses previewDialog.imageLabel = "Image preview"
    const previewImage = screen.getByRole("img", { name: "Image preview" });
    expect(previewImage).toHaveAttribute("src", "C:/tmp/dog.png");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "File Preview" })).not.toBeInTheDocument();
    });
  });

  it("uses separate actions for video preview playback and video replacement", async () => {
    mockEditingContentId = 9;
    render(<EditContentModal />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "File preview" })).toBeInTheDocument();
    });

    const fileInput = document.getElementById("file-upload-edit") as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    const fileInputClickSpy = vi.spyOn(fileInput, "click");

    fireEvent.click(screen.getByRole("button", { name: "File preview" }));
    expect(fileInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "File Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewPlayer = screen.getByLabelText("Video preview player");
    expect(previewPlayer).toHaveAttribute("src", "C:/tmp/video-edit-preview.mp4");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "File Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to replace" }));
    await waitFor(() => {
      expect(mockDialogOpen).toHaveBeenCalledWith({ multiple: false, directory: false });
    });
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
