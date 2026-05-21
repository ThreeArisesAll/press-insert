import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { DeleteContentModal } from "../components/modals/DeleteContentModal";
import type { Content } from "../types";

const closeDeleteContentModal = vi.fn();
const removeContent = vi.fn();

const mockModalState = {
  isDeleteContentModalOpen: true,
  closeDeleteContentModal,
  deletingContentId: 1,
  deletingContentIds: [1],
};

const setContents = vi.fn();

const mockContentState: { contents: Content[]; removeContent: typeof removeContent; setContents: typeof setContents } =
  { contents: [], removeContent, setContents };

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
  useModalStore: vi.fn(() => mockModalState),
  useContentStore: vi.fn((selector?: (state: typeof mockContentState) => unknown) =>
    selector ? selector(mockContentState) : mockContentState,
  ),
}));

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  rapid_id: overrides.rapid_id ?? 10,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? "Delete me",
  image_path: overrides.image_path ?? null,
  video_path: overrides.video_path ?? null,
  audio_path: overrides.audio_path ?? null,
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? Date.now(),
  updated_at: overrides.updated_at ?? Date.now(),
});

describe("DeleteContentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockModalState.isDeleteContentModalOpen = true;
    mockModalState.deletingContentId = 1;
    mockModalState.deletingContentIds = [1];
    mockContentState.contents = [createContent()];
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("renders destructive style content aligned with delete modal pattern", () => {
    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByText("You are about to delete this content. This action cannot be undone!")).toBeInTheDocument();
    expect(screen.getByText("Warning: This content will be permanently lost after deletion.")).toBeInTheDocument();
    expect(screen.getByText("Rapid ID: 10")).toBeInTheDocument();
  });

  it("deletes content when confirm button is clicked", async () => {
    render(<DeleteContentModal />);

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: 1 });
    });
    expect(setContents).toHaveBeenCalledWith([]);
    expect(closeDeleteContentModal).toHaveBeenCalledTimes(1);
  });

  it("deletes content when pressing Ctrl+Enter", async () => {
    render(<DeleteContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Content" }), { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("delete_content", { id: 1 });
    });
    expect(setContents).toHaveBeenCalledWith([]);
    expect(closeDeleteContentModal).toHaveBeenCalledTimes(1);
  });

  it("does not delete content when pressing Enter without modifiers", async () => {
    render(<DeleteContentModal />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete Content" }), { key: "Enter" });

    await waitFor(() => {
      expect(invoke).not.toHaveBeenCalled();
    });
    expect(setContents).not.toHaveBeenCalled();
    expect(closeDeleteContentModal).not.toHaveBeenCalled();
  });

  it("renders bulk delete preview and deletes all selected contents in order", async () => {
    mockModalState.deletingContentId = 2;
    mockModalState.deletingContentIds = [2, 1];
    mockContentState.contents = [
      createContent({ id: 1, rapid_id: 11, text_value: "First" }),
      createContent({ id: 2, rapid_id: 22, text_value: "Second" }),
      createContent({ id: 3, rapid_id: 33, text_value: "Third" }),
    ];

    render(<DeleteContentModal />);

    expect(screen.getByText("Delete Contents")).toBeInTheDocument();
    expect(
      screen.getByText("You are about to delete these contents. This action cannot be undone!"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 contents")).toBeInTheDocument();
    expect(screen.getByText("Rapid IDs: 22, 11")).toBeInTheDocument();
    expect(screen.getByText("Warning: These contents will be permanently lost after deletion.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenNthCalledWith(1, "delete_content", { id: 2 });
      expect(invoke).toHaveBeenNthCalledWith(2, "delete_content", { id: 1 });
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
      createContent({ id: 1, content_type: "image", image_path: "/img/cat.png", text_value: "A cat" }),
    ];

    render(<DeleteContentModal />);

    const previewButton = screen.getByRole("button", { name: "Click to preview image" });
    expect(previewButton.querySelector("img")).toHaveAttribute("src", "resolved:/img/cat.png");

    fireEvent.click(previewButton);

    expect(screen.getByTestId("image-preview-dialog")).toHaveAttribute("data-src", "resolved:/img/cat.png");
  });

  it("renders a video preview button for video content and opens the dialog on click", () => {
    mockContentState.contents = [createContent({ id: 1, content_type: "video", video_path: "/vid/demo.mp4" })];

    render(<DeleteContentModal />);

    const previewButton = screen.getByRole("button", { name: "Click to preview video" });
    expect(previewButton.querySelector("video")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("video-preview-dialog")).toHaveAttribute("data-src", "resolved:/vid/demo.mp4");
  });

  it("renders an audio preview button for audio content and opens the dialog on click", () => {
    mockContentState.contents = [createContent({ id: 1, content_type: "audio", audio_path: "/audio/sample.mp3" })];

    render(<DeleteContentModal />);

    const previewButton = screen.getByRole("button", { name: "Click to preview audio" });
    expect(previewButton.querySelector("[data-testid='audio-thumbnail-play-icon']")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("audio-preview-dialog")).toHaveAttribute("data-src", "resolved:/audio/sample.mp3");
  });

  it("shows text preview instead of media buttons for text content", () => {
    mockContentState.contents = [createContent({ id: 1, content_type: "text", text_value: "Hello world" })];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview image" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview video" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview audio" })).not.toBeInTheDocument();
    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("does not show media preview buttons in bulk delete mode", () => {
    mockModalState.deletingContentId = 1;
    mockModalState.deletingContentIds = [1, 2];
    mockContentState.contents = [
      createContent({ id: 1, content_type: "image", image_path: "/img/a.png" }),
      createContent({ id: 2, content_type: "video", video_path: "/vid/b.mp4" }),
    ];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview image" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview video" })).not.toBeInTheDocument();
    expect(screen.getByText("2 contents")).toBeInTheDocument();
  });

  it("does not render a preview button when content_type is image but image_path is null", () => {
    mockContentState.contents = [createContent({ id: 1, content_type: "image", image_path: null })];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview image" })).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  it("does not render a preview button when content_type is video but video_path is null", () => {
    mockContentState.contents = [createContent({ id: 1, content_type: "video", video_path: null })];

    render(<DeleteContentModal />);

    expect(screen.queryByRole("button", { name: "Click to preview video" })).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Content transition (null safety) — regression tests for hooks reordering fix
  // ---------------------------------------------------------------------------

  it("renders nothing without crashing when target content is null during transition", () => {
    // Set deletingContentIds to reference content that doesn't exist
    mockModalState.deletingContentId = 999;
    mockModalState.deletingContentIds = [999];
    mockContentState.contents = [];

    const { container } = render(<DeleteContentModal />);

    // Should not crash — renders nothing
    expect(container.firstChild).toBeNull();
  });

  it("does not crash when content becomes empty after deletion", () => {
    mockContentState.contents = [createContent({ id: 1, text_value: "Delete me" })];

    const { rerender } = render(<DeleteContentModal />);

    // Modal should render with the content
    expect(screen.getByText("Delete me")).toBeInTheDocument();

    // Simulate post-delete state — content removed from store
    mockContentState.contents = [];

    // Re-render triggers state re-evaluation
    rerender(<DeleteContentModal />);

    // Should not crash
    expect(screen.queryByText("Delete me")).not.toBeInTheDocument();
  });

  it("does not crash when deletingContentIds transitions to empty array while modal is open", () => {
    mockContentState.contents = [createContent({ id: 1 })];

    const { rerender } = render(<DeleteContentModal />);

    expect(screen.getByText("Delete Content")).toBeInTheDocument();

    // Simulate the modal clearing its IDs
    mockModalState.deletingContentId = null;
    mockModalState.deletingContentIds = [];

    rerender(<DeleteContentModal />);

    // No crash
    expect(screen.queryByText("Delete Content")).not.toBeInTheDocument();
  });
});
