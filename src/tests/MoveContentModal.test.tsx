import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "./testUtils";
import { MoveContentModal } from "../components/modals/MoveContentModal";
import type { Content, Library } from "../types";

const { closeMoveContentModal, mockModalState, mockContentState, mockAppState, mockLibraryState } = vi.hoisted(() => {
  const closeMoveContentModal = vi.fn();
  return {
    closeMoveContentModal,
    mockModalState: {
      isMoveContentModalOpen: true as boolean,
      closeMoveContentModal,
      movingContentId: 1 as number | null,
      movingContentIds: [1] as number[],
    },
    mockContentState: { contents: [] as Content[] },
    mockAppState: { libraries: [] as Library[] },
    mockLibraryState: { libraries: [] as Library[] },
  };
});

vi.mock("../store", () => ({
  useModalStore: vi.fn(() => mockModalState),
  useContentDataStore: Object.assign(
    vi.fn((selector?: (state: typeof mockContentState) => unknown) => {
      return selector ? selector(mockContentState) : mockContentState;
    }),
    { getState: () => mockContentState, subscribe: vi.fn() },
  ),
  useAppStore: Object.assign(
    vi.fn((selector?: (state: typeof mockAppState) => unknown) => {
      return selector ? selector(mockAppState) : mockAppState;
    }),
    { getState: () => mockAppState, subscribe: vi.fn() },
  ),
  useLibraryStore: Object.assign(
    vi.fn((selector?: (state: typeof mockLibraryState) => unknown) => {
      return selector ? selector(mockLibraryState) : mockLibraryState;
    }),
    { getState: () => mockLibraryState, subscribe: vi.fn() },
  ),
}));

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

const createLibrary = (id: number, name: string): Library => ({
  id,
  name,
  library_type: id === 0 ? "clipboard" : "custom",
  position: id,
  created_at: Date.now(),
  updated_at: Date.now(),
});

const createContent = (overrides: Partial<Content> = {}): Content => ({
  id: overrides.id ?? 1,
  rapid_id: overrides.rapid_id ?? 10,
  library_id: overrides.library_id ?? 1,
  content_type: overrides.content_type ?? "text",
  text_value: overrides.text_value ?? "Move me",
  image_path: overrides.image_path ?? null,
  video_path: overrides.video_path ?? null,
  audio_path: overrides.audio_path ?? null,
  is_starred: overrides.is_starred ?? false,
  position: overrides.position ?? 0,
  created_at: overrides.created_at ?? Date.now(),
  updated_at: overrides.updated_at ?? Date.now(),
});

describe("MoveContentModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockModalState.isMoveContentModalOpen = true;
    mockModalState.movingContentId = 1;
    mockModalState.movingContentIds = [1];
    mockContentState.contents = [createContent({ id: 1, library_id: 1, text_value: "Text to move" })];
    mockAppState.libraries = [createLibrary(1, "Library A"), createLibrary(2, "Library B")];
    mockLibraryState.libraries = [];
  });

  it("moves content to selected library", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockAppState.libraries = [
      createLibrary(1, "Library A"),
      createLibrary(2, "Library B"),
      createLibrary(3, "Library C"),
    ];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const targetLibraryGroup = screen.getByRole("radiogroup", { name: "Target Library" });
    expect(targetLibraryGroup).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Library B" })).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: "Library C" }));

    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(onMoveContent).toHaveBeenCalledWith([1], 3);
    });
    expect(closeMoveContentModal).toHaveBeenCalledTimes(1);
  });

  it("moves content with Ctrl+Enter", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Move Content" }), { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(onMoveContent).toHaveBeenCalledWith([1], 2);
    });
    expect(closeMoveContentModal).toHaveBeenCalledTimes(1);
  });

  it("submits the full ordered selection for bulk cross-library moves", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockModalState.movingContentId = 2;
    mockModalState.movingContentIds = [2, 1, 3];
    mockContentState.contents = [
      createContent({ id: 1, rapid_id: 11, library_id: 1, text_value: "First" }),
      createContent({ id: 2, rapid_id: 22, library_id: 1, text_value: "Second" }),
      createContent({ id: 3, rapid_id: 33, library_id: 2, text_value: "Third" }),
    ];
    mockAppState.libraries = [
      createLibrary(1, "Library A"),
      createLibrary(2, "Library B"),
      createLibrary(3, "Library C"),
    ];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.getByText("3 items")).toBeInTheDocument();
    expect(screen.getByText("Rapid ID: 22, 11, 33")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Library C" }));
    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(onMoveContent).toHaveBeenCalledWith([2, 1, 3], 3);
    });
  });

  it("shows unavailable state when no other library exists", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockAppState.libraries = [createLibrary(1, "Only Library")];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.getByText("No libraries available.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  });

  it("shows item counts for each target library", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [
      createContent({ id: 1, library_id: 1, text_value: "Text to move" }),
      createContent({ id: 2, library_id: 2, text_value: "B-1" }),
      createContent({ id: 3, library_id: 2, text_value: "B-2" }),
      createContent({ id: 4, library_id: 3, text_value: "C-1" }),
    ];
    mockAppState.libraries = [
      createLibrary(1, "Library A"),
      createLibrary(2, "Library B"),
      createLibrary(3, "Library C"),
    ];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const libraryBRow = screen.getByText("Library B").closest("button");
    const libraryCRow = screen.getByText("Library C").closest("button");

    expect(libraryBRow).not.toBeNull();
    expect(libraryCRow).not.toBeNull();
    expect(within(libraryBRow as HTMLButtonElement).getByText("(2)")).toBeInTheDocument();
    expect(within(libraryCRow as HTMLButtonElement).getByText("(1)")).toBeInTheDocument();
  });

  it("shows top and bottom gradient indicators when the target list is scrollable", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockAppState.libraries = [
      createLibrary(1, "Library A"),
      createLibrary(2, "Library B"),
      createLibrary(3, "Library C"),
      createLibrary(4, "Library D"),
      createLibrary(5, "Library E"),
      createLibrary(6, "Library F"),
      createLibrary(7, "Library G"),
      createLibrary(8, "Library H"),
      createLibrary(9, "Library I"),
      createLibrary(10, "Library J"),
    ];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const scrollContainer = screen.getByRole("radiogroup");
    let scrollTop = 0;

    Object.defineProperty(scrollContainer, "scrollTop", { configurable: true, get: () => scrollTop });
    Object.defineProperty(scrollContainer, "scrollHeight", { configurable: true, get: () => 500 });
    Object.defineProperty(scrollContainer, "clientHeight", { configurable: true, get: () => 220 });

    fireEvent.scroll(scrollContainer);

    await waitFor(() => {
      expect(screen.getByTestId("more-content-indicator")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("top-content-indicator")).not.toBeInTheDocument();

    scrollTop = 32;
    fireEvent.scroll(scrollContainer);

    await waitFor(() => {
      expect(screen.getByTestId("top-content-indicator")).toBeInTheDocument();
    });
  });

  it("shows error message when move fails", async () => {
    const onMoveContent = vi.fn().mockRejectedValue(new Error("Move failed"));

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Move failed");
    expect(alert).toHaveClass("border-destructive/20", "bg-destructive/10", "text-destructive");
    expect(closeMoveContentModal).not.toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------------
  // Media preview
  // ---------------------------------------------------------------------------

  it("renders an image preview button for image content and opens the dialog on click", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, content_type: "image", image_path: "/img/dog.png" })];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const previewButton = screen.getByRole("button", { name: "Click to preview image" });
    expect(previewButton.querySelector("img")).toHaveAttribute("src", "resolved:/img/dog.png");

    fireEvent.click(previewButton);

    expect(screen.getByTestId("image-preview-dialog")).toHaveAttribute("data-src", "resolved:/img/dog.png");
  });

  it("renders a video preview button for video content and opens the dialog on click", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, content_type: "video", video_path: "/vid/tutorial.mp4" })];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const previewButton = screen.getByRole("button", { name: "Click to preview video" });
    expect(previewButton.querySelector("video")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("video-preview-dialog")).toHaveAttribute("data-src", "resolved:/vid/tutorial.mp4");
  });

  it("renders an audio preview button for audio content and opens the dialog on click", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, content_type: "audio", audio_path: "/audio/sound.mp3" })];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    const previewButton = screen.getByRole("button", { name: "Click to preview audio" });
    expect(previewButton.querySelector("[data-testid='audio-thumbnail-play-icon']")).toBeInTheDocument();

    fireEvent.click(previewButton);

    expect(screen.getByTestId("audio-preview-dialog")).toHaveAttribute("data-src", "resolved:/audio/sound.mp3");
  });

  it("shows text preview instead of media buttons for text content", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, content_type: "text", text_value: "Hello world" })];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.queryByRole("button", { name: "Click to preview image" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview video" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview audio" })).not.toBeInTheDocument();
    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("does not show media preview buttons in bulk move mode", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockModalState.movingContentId = 1;
    mockModalState.movingContentIds = [1, 2];
    mockContentState.contents = [
      createContent({ id: 1, content_type: "image", image_path: "/img/a.png" }),
      createContent({ id: 2, content_type: "video", video_path: "/vid/b.mp4" }),
    ];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.queryByRole("button", { name: "Click to preview image" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Click to preview video" })).not.toBeInTheDocument();
    expect(screen.getByText("2 items")).toBeInTheDocument();
  });

  it("does not render a preview button when content_type is image but image_path is null", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, content_type: "image", image_path: null })];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.queryByRole("button", { name: "Click to preview image" })).not.toBeInTheDocument();
    expect(screen.getByText(/Rapid ID/)).toBeInTheDocument();
  });

  it("does not render a preview button when content_type is video but video_path is null", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, content_type: "video", video_path: null })];

    render(<MoveContentModal onMoveContent={onMoveContent} />);

    expect(screen.queryByRole("button", { name: "Click to preview video" })).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Content transition (null safety) — regression tests for hooks reordering fix
  // ---------------------------------------------------------------------------

  it("renders nothing and does not crash when primary moving content is null", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    // Set content that doesn't exist in the store — primaryMovingContent will be null
    mockModalState.movingContentId = 999;
    mockModalState.movingContentIds = [999];
    mockContentState.contents = [];

    const { container } = render(<MoveContentModal onMoveContent={onMoveContent} />);

    // Should not crash — renders nothing (empty container)
    expect(container.firstChild).toBeNull();
  });

  it("does not crash when contents become empty after a move completes", async () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, library_id: 1, text_value: "Move me" })];
    mockAppState.libraries = [createLibrary(1, "Library A"), createLibrary(2, "Library B")];

    const { rerender } = render(<MoveContentModal onMoveContent={onMoveContent} />);

    // Modal should render with the content
    expect(screen.getByText("Move me")).toBeInTheDocument();

    // Simulate the move — content is removed from source library
    // and the modal's movingContentIds still reference the old content
    mockContentState.contents = [];

    // Re-render triggers state re-evaluation — primaryMovingContent becomes null
    // Before the fix: early return before hooks → "Rendered fewer hooks" crash
    // After the fix: hooks before early return → null render
    rerender(<MoveContentModal onMoveContent={onMoveContent} />);

    // Should not crash — the modal rendered nothing
    expect(screen.queryByText("Move me")).not.toBeInTheDocument();
  });

  it("does not crash when movingContentIds transitions to empty array while modal is open", () => {
    const onMoveContent = vi.fn().mockResolvedValue(undefined);
    mockContentState.contents = [createContent({ id: 1, library_id: 1 })];

    const { rerender } = render(<MoveContentModal onMoveContent={onMoveContent} />);

    // Modal renders
    expect(screen.getByText("Library B")).toBeInTheDocument();

    // Simulate the move modal clearing its IDs (as would happen when
    // closeMoveContentModal is called but the component is still mounted)
    mockModalState.movingContentId = null;
    mockModalState.movingContentIds = [];

    // Re-render — primaryMovingContent becomes null
    rerender(<MoveContentModal onMoveContent={onMoveContent} />);

    // No crash
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });
});
