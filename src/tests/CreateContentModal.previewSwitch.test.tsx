import { asLibraryId } from "../types";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { CreateContentModal } from "../components/modals/CreateContentModal";

const closeModal = vi.fn();
const addToContentStore = vi.fn();
const setLastAddedContentId = vi.fn();
const setSelectedContentId = vi.fn();

const mockModalStoreState = {
  openModals: new Map([["createContent", { isOpen: true }]]),
  isModalOpen: (id: string) => id === "createContent",
  getModalParams: (id: string) => undefined,
  closeModal,
  openModal: vi.fn(),
  isAnyModalOpen: () => true,
  updateModalParams: vi.fn(),
  closeAllModals: vi.fn(),
  registerExternalDialog: vi.fn(),
  unregisterExternalDialog: vi.fn(),
  externalDialogOpenCount: 0,
};

const mockLibraryState = { selectedLibraryId: asLibraryId(1) };

const mockContentDataState = { contents: [], createContent: addToContentStore, setSelectedContentId };
const mockContentUiState = { setLastAddedContentId };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockImplementation((cmd: string) => {
    if (cmd === "check_file_exists") return Promise.resolve(true);
    return Promise.resolve(undefined);
  }),
}));

vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => false }));

vi.mock("../utils/contentTypeRegistry", () => {
  const registry = {
    get: (type: string) => ({
      labelKey: `createContent.tab${type.charAt(0).toUpperCase()}${type.slice(1)}`,
      showInCreateModal: true,
    }),
    getAll: () => [
      { type: "text", labelKey: "createContent.tabText", showInCreateModal: true },
      { type: "file", labelKey: "createContent.tabFile", showInCreateModal: true },
      { type: "url", labelKey: "createContent.tabUrl", showInCreateModal: true },
    ],
  };
  return { __esModule: true, contentTypeRegistry: registry };
});

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: any) => unknown) =>
    selector ? selector(mockModalStoreState) : mockModalStoreState,
  ),
  useContentDataStore: vi.fn((selector?: (state: typeof mockContentDataState) => unknown) =>
    selector ? selector(mockContentDataState) : mockContentDataState,
  ),
  useContentUiStore: vi.fn((selector?: (state: typeof mockContentUiState) => unknown) =>
    selector ? selector(mockContentUiState) : mockContentUiState,
  ),
  useLibraryStore: vi.fn((selector?: (state: typeof mockLibraryState) => unknown) =>
    selector ? selector(mockLibraryState) : mockLibraryState,
  ),
}));

describe("CreateContentModal image preview switching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    mockLibraryState.selectedLibraryId = 1;
    mockContentDataState.contents = [];

    vi.spyOn(URL, "createObjectURL").mockImplementation((file: File | Blob) => {
      return `blob:${(file as File).name ?? "preview"}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens image preview dialog when clicking selected image", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "File" }));

    const fileInput = document.getElementById("file-upload") as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const imageFile = new File(["image"], "previewable.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("File preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to preview file" }));

    const previewDialog = await screen.findByRole("dialog", { name: "File Preview" });
    expect(previewDialog).toBeInTheDocument();

    // The preview dialog uses previewDialog.imageLabel = "Image preview"
    const previewImage = screen.getByRole("img", { name: "Image preview" });
    expect(previewImage).toHaveAttribute("src", "blob:previewable.png");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "File Preview" })).not.toBeInTheDocument();
    });
  });

  it("closes image preview dialog when clicking blank area", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "File" }));

    const fileInput = document.getElementById("file-upload") as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const imageFile = new File(["image"], "blank-close.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });

    await waitFor(() => {
      expect(screen.getByAltText("File preview")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to preview file" }));

    const previewDialog = await screen.findByRole("dialog", { name: "File Preview" });
    expect(previewDialog).toBeInTheDocument();

    fireEvent.click(previewDialog);

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "File Preview" })).not.toBeInTheDocument();
    });
  });

  it("uses separate actions for video preview playback and video replacement", async () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "File" }));

    const fileInput = document.getElementById("file-upload") as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const videoFile = new File(["video"], "clip-preview.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [videoFile] } });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Click to preview file" })).toBeInTheDocument();
    });

    const fileInputClickSpy = vi.spyOn(fileInput, "click");

    fireEvent.click(screen.getByRole("button", { name: "Click to preview file" }));
    expect(fileInputClickSpy).not.toHaveBeenCalled();

    const previewDialog = await screen.findByRole("dialog", { name: "File Preview" });
    expect(previewDialog).toBeInTheDocument();

    const previewPlayer = screen.getByLabelText("Video preview player");
    expect(previewPlayer).toHaveAttribute("src", "blob:clip-preview.mp4");

    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "File Preview" })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Click to replace" }));
    expect(fileInputClickSpy).toHaveBeenCalledTimes(1);
  });

  it("shows and clears the Remove action for media text notes", () => {
    render(<CreateContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "File" }));

    const noteInput = screen.getByPlaceholderText("Add a note...");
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

    const tabButton = screen.getByRole("button", { name: "File" });
    tabButton.focus();
    expect(tabButton).toHaveFocus();
    fireEvent.click(tabButton);
    expect(screen.getByPlaceholderText("Add a note...")).toHaveFocus();
  });
});
