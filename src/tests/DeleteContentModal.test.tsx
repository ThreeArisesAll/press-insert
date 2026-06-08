import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { DeleteContentModal } from "../components/modals/DeleteContentModal";
import type { Content, ContentId } from "../types";
import { createContent } from "./helpers/contentFactory";

const closeModal = vi.fn();

let mockDeleteParams: { contentId: ContentId | null; contentIds: ContentId[] } = {
  contentId: 1 as ContentId,
  contentIds: [1 as ContentId],
};

function buildModalStoreState() {
  return {
    openModals: new Map([["deleteContent", { isOpen: true, params: mockDeleteParams }]]),
    isModalOpen: (id: string) => id === "deleteContent",
    getModalParams: (id: string) => (id === "deleteContent" ? mockDeleteParams : undefined),
    closeModal,
    openModal: vi.fn(),
    isAnyModalOpen: () => true,
    updateModalParams: vi.fn(),
    closeAllModals: vi.fn(),
    registerExternalDialog: vi.fn(),
    unregisterExternalDialog: vi.fn(),
    externalDialogOpenCount: 0,
  };
}

const setContents = vi.fn();

const mockContentState: { contents: Content[]; setContents: typeof setContents } = { contents: [], setContents };

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../hooks/useGlobalKeydown", () => ({ useGlobalKeydown: vi.fn(), stopGlobalKeydownDispatch: vi.fn() }));

vi.mock("../utils/imageSrc", () => ({ resolveImageSrc: (path: string) => `resolved:${path}` }));

vi.mock("../components/modals/ImagePreviewDialog", () => ({
  default: ({ isOpen, imageSrc }: { isOpen: boolean; imageSrc: string }) =>
    isOpen ? <div data-testid="image-preview-dialog" data-src={imageSrc} /> : null,
}));

vi.mock("../components/modals/VideoPreviewDialog", () => ({
  default: ({ isOpen, videoSrc }: { isOpen: boolean; videoSrc: string }) =>
    isOpen ? <div data-testid="video-preview-dialog" data-src={videoSrc} /> : null,
}));

vi.mock("../components/modals/AudioPreviewDialog", () => ({
  default: ({ isOpen, audioSrc }: { isOpen: boolean; audioSrc: string }) =>
    isOpen ? <div data-testid="audio-preview-dialog" data-src={audioSrc} /> : null,
}));

vi.mock("../store", () => ({
  useModalStore: vi.fn((selector?: (state: any) => unknown) => {
    const state = buildModalStoreState();
    return selector ? selector(state) : state;
  }),
  useContentDataStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) =>
    selector ? selector(mockContentState) : mockContentState,
  ),
}));

describe("DeleteContentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDeleteParams = { contentId: 1 as ContentId, contentIds: [1 as ContentId] };
    mockContentState.contents = [createContent({ rapid_id: asContentId(10) })];
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("renders destructive style content aligned with delete modal pattern", () => {
    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByText("You are about to delete this item. This action cannot be undone!")).toBeInTheDocument();
    expect(screen.getByText("Warning: This item will be permanently lost once deleted.")).toBeInTheDocument();
    expect(screen.getByText("Rapid ID: 10")).toBeInTheDocument();
  });

  it("deletes content when confirm button is clicked", async () => {
    render(<DeleteContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: asContentId(1) });
    });
    expect(setContents).toHaveBeenCalledWith([]);
    expect(closeModal).toHaveBeenCalledWith("deleteContent");
  });

  it("deletes content when pressing Ctrl+Enter", async () => {
    render(<DeleteContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Content" }), { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: asContentId(1) });
    });
    expect(setContents).toHaveBeenCalledWith([]);
    expect(closeModal).toHaveBeenCalledWith("deleteContent");
  });

  it("does not delete content when pressing Enter without modifiers", async () => {
    render(<DeleteContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Content" }), { key: "Enter" });

    await waitFor(() => {
      expect(invoke).not.toHaveBeenCalled();
    });
    expect(setContents).not.toHaveBeenCalled();
    expect(closeModal).not.toHaveBeenCalled();
  });

  it("renders bulk delete preview and deletes all selected contents in order", async () => {
    mockDeleteParams = { contentId: 2 as ContentId, contentIds: [2 as ContentId, 1 as ContentId] };
    mockContentState.contents = [
      createContent({ id: asContentId(1), rapid_id: asContentId(11), text_value: "First" }),
      createContent({ id: asContentId(2), rapid_id: asContentId(22), text_value: "Second" }),
      createContent({ id: asContentId(3), rapid_id: asContentId(33), text_value: "Third" }),
    ];

    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();
    expect(screen.getByText("You are about to delete these items. This action cannot be undone!")).toBeInTheDocument();
    expect(screen.getByText("2 items")).toBeInTheDocument();
    expect(screen.getByText("Rapid IDs: 22, 11")).toBeInTheDocument();
    expect(screen.getByText("Warning: These items will be permanently lost once deleted.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenNthCalledWith(1, "delete_content", { id: asContentId(2) });
      expect(invoke).toHaveBeenNthCalledWith(2, "delete_content", { id: asContentId(1) });
    });
    expect(setContents).toHaveBeenCalledWith([mockContentState.contents[2]]);
  });

  it("returns null when target content is missing", () => {
    mockContentState.contents = [];

    render(<DeleteContentModal />);

    expect(screen.queryByText("Delete Content")).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Media preview
  // ---------------------------------------------------------------------------

  it("renders an image preview button for image content and opens the dialog on click", () => {
    mockContentState.contents = [
      createContent({ id: asContentId(1), content_type: "file", file_path: "/img/cat.png", text_value: "A cat" }),
    ];

    render(<DeleteContentModal />);

    const previewButton = screen.getByRole("button", { name: "Click to preview file" });
    expect(previewButton.querySelector("img")).toHaveAttribute("src", "resolved:/img/cat.png");

    fireEvent.click(previewButton);

    expect(screen.getByTestId("image-preview-dialog")).toHaveAttribute("data-src", "resolved:/img/cat.png");
  });

  it("renders a video preview button for video content and opens the dialog on click", () => {
    mockContentState.contents = [
      createContent({ id: asContentId(1), content_type: "file", file_path: "/vid/demo.mp4" }),
    ];

    render(<DeleteContentModal />);

    const previewButton = screen.getByRole("button", { name: "Click to preview file" });
    expect(previewButton.querySelector("video")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("video-preview-dialog")).toHaveAttribute("data-src", "resolved:/vid/demo.mp4");
  });

  it("renders an audio preview button for audio content and opens the dialog on click", () => {
    mockContentState.contents = [
      createContent({ id: asContentId(1), content_type: "file", file_path: "/audio/sample.mp3" }),
    ];

    render(<DeleteContentModal />);

    const previewButton = screen.getByRole("button", { name: "Click to preview file" });
    expect(previewButton.querySelector("[data-testid='audio-thumbnail-play-icon']")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("audio-preview-dialog")).toHaveAttribute("data-src", "resolved:/audio/sample.mp3");
  });

  it("shows text preview instead of media buttons for text content", () => {
    mockContentState.contents = [
      createContent({ id: asContentId(1), content_type: "text", text_value: "Hello world" }),
    ];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("does not show media preview buttons in bulk delete mode", () => {
    mockDeleteParams = { contentId: 1 as ContentId, contentIds: [1 as ContentId, 2 as ContentId] };
    mockContentState.contents = [
      createContent({ id: asContentId(1), content_type: "file", file_path: "/img/a.png" }),
      createContent({ id: asContentId(2), content_type: "file", file_path: "/vid/b.mp4" }),
    ];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.getByText("2 items")).toBeInTheDocument();
  });

  it("does not render a preview button when content_type is file but file_path is null (image)", () => {
    mockContentState.contents = [createContent({ id: asContentId(1), content_type: "file", file_path: null })];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  it("does not render a preview button when content_type is file but file_path is null (video)", () => {
    mockContentState.contents = [createContent({ id: asContentId(1), content_type: "file", file_path: null })];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview file" })).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Content transition (null safety) -- regression tests for hooks reordering fix
  // ---------------------------------------------------------------------------

  it("renders nothing without crashing when target content is null during transition", () => {
    mockDeleteParams = { contentId: 999 as ContentId, contentIds: [999 as ContentId] };
    mockContentState.contents = [];

    const { container } = render(<DeleteContentModal />);

    expect(container.firstChild).toBeNull();
  });

  it("does not crash when content becomes empty after deletion", () => {
    mockContentState.contents = [createContent({ id: asContentId(1), text_value: "Delete me" })];

    const { rerender } = render(<DeleteContentModal />);

    expect(screen.getByText("Delete me")).toBeInTheDocument();

    mockContentState.contents = [];

    rerender(<DeleteContentModal />);

    expect(screen.queryByText("Delete me")).not.toBeInTheDocument();
  });

  it("does not crash when deletingContentIds transitions to empty array while modal is open", () => {
    mockContentState.contents = [createContent({ id: asContentId(1) })];

    const { rerender } = render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();

    mockDeleteParams = { contentId: null, contentIds: [] };

    rerender(<DeleteContentModal />);

    expect(screen.queryByText("Delete Content")).not.toBeInTheDocument();
  });
});
