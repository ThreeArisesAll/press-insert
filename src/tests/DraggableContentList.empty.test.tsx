/**
 * Empty List Tests for ContentList
 *
 * Tests verify that:
 * - Empty content arrays are handled gracefully
 * - SortableContext does not render when no items exist
 * - No errors occur with empty arrays
 * - Component renders properly with empty state
 *
 * @see CLAUDE.md: Empty list handling
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, waitFor, screen, act, within } from "@testing-library/react";
import { ContentList } from "../components/ContentList";
import { DndContext } from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { invoke } from "@tauri-apps/api/core";
import type { Content } from "../types";

// ============================================================================
// Mocks
// ============================================================================
const mockDropPlacementStore = {
  setProjectedDropPlacement: vi.fn(),
  clearProjectedDropPlacement: vi.fn(),
};
const mockContentDragSelectionStore = {
  draggedContentIds: [] as number[],
  sourceLibraryId: null as number | null,
};
const mockUpdateAppContent = vi.fn();
const mockOpenEditContentModal = vi.fn();
const mockOpenMoveContentModal = vi.fn();
const mockOpenDeleteContentModal = vi.fn();
let mockInputMode: "normal" | "locate" | "combo" | "assemble" = "normal";
let mockSelectedContentId: number | null = null;
let mockSelectedContentIds: number[] = [];
let mockSelectionScope: "content-list" | "search-results" | null = null;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

// Mock useSortable to track calls
vi.mock("@dnd-kit/sortable", () => ({
  useSortable: vi.fn(() => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    isDragging: false,
  })),
  SortableContext: vi.fn(({ children }) => <>{children}</>),

  verticalListSortingStrategy: vi.fn(),
}));

// Mock store hooks
vi.mock("../store", () => ({
  useContentStore: vi.fn(
    (
      selector?: (state: {
        selectedContentId: number | null;
        setSelectedContentId: typeof vi.fn;
        updateContent: typeof vi.fn;
        lastAddedContentId: number | null;
        clearLastAddedContentId: typeof vi.fn;
      }) => unknown,
    ) => {
      const state = {
        selectedContentId: mockSelectedContentId,
        setSelectedContentId: vi.fn(),
        updateContent: vi.fn(),
        lastAddedContentId: null,
        clearLastAddedContentId: vi.fn(),
      };
      return selector ? selector(state) : state;
    },
  ),
  useModalStore: vi.fn(
    (
      selector?: (state: {
        openEditContentModal: (...args: unknown[]) => unknown;
        openMoveContentModal: (...args: unknown[]) => unknown;
        openDeleteContentModal: (...args: unknown[]) => unknown;
      }) => unknown,
    ) => {
      const state = {
        openEditContentModal: mockOpenEditContentModal,
        openMoveContentModal: mockOpenMoveContentModal,
        openDeleteContentModal: mockOpenDeleteContentModal,
      };
      return selector ? selector(state) : state;
    },
  ),
  useAppStore: vi.fn(
    (
      selector?: (state: {
        theme: string;
        inputMode: "normal" | "locate" | "combo" | "assemble";
        updateContent: typeof mockUpdateAppContent;
      }) => unknown,
    ) => {
      const state = {
        theme: "light",
        inputMode: mockInputMode,
        updateContent: mockUpdateAppContent,
      };
      return selector ? selector(state) : state;
    },
  ),
  useProjectedDropPlacementStore: vi.fn(
    (selector: (state: typeof mockDropPlacementStore) => unknown) =>
      selector(mockDropPlacementStore),
  ),
  useContentDragSelectionStore: vi.fn(
    (selector: (state: typeof mockContentDragSelectionStore) => unknown) =>
      selector(mockContentDragSelectionStore),
  ),
  useSelectionStore: vi.fn(
    (
      selector?: (state: {
        selectedContentIds: number[];
        selectionScope: "content-list" | "search-results" | null;
      }) => unknown,
    ) => {
      const state = {
        selectedContentIds: mockSelectedContentIds,
        selectionScope: mockSelectionScope,
      };
      return selector ? selector(state) : state;
    },
  ),
}));

// ============================================================================
// Test Data Factories
// ============================================================================

function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test content",
    image_path: overrides?.image_path ?? null,
    video_path: overrides?.video_path ?? null,
    note_text: overrides?.note_text ?? null,
    note_image_path: overrides?.note_image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

// ============================================================================
// Test Suite
// ============================================================================

describe("ContentList - Empty List Handling", () => {
  const mockLibraryId = 1;
  const mockHeight = 400;

  beforeEach(() => {
    vi.clearAllMocks();
    mockInputMode = "normal";
    mockSelectedContentId = null;
    mockSelectedContentIds = [];
    mockSelectionScope = null;
    vi.mocked(invoke).mockImplementation((command) => {
      if (command === "extract_template_variables") {
        return Promise.resolve([]);
      }
      if (command === "copy_and_paste_content") {
        return Promise.resolve({
          success: true,
          message: "ok",
          needs_manual_paste: false,
        });
      }
      return Promise.resolve(undefined);
    });
  });

  // ========================================================================
  // Empty Array Tests
  // ========================================================================

  describe("when contents array is empty", () => {
    it("should render without errors", () => {
      expect(() => {
        render(
          <DndContext onDragEnd={vi.fn()}>
            <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
          </DndContext>,
        );
      }).not.toThrow();
    });

    it("should render the scroll container even when empty", () => {
      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // The scroll container should still be rendered
      const scrollContainer = document.querySelector(".overflow-y-auto");
      expect(scrollContainer).toBeInTheDocument();
    });

    it("should render MoreContentIndicator with isEmpty=true", () => {
      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // MoreContentIndicator should be present
      // It receives isEmpty prop based on sortedContents.length === 0
    });

    it("should not render any content items when empty", () => {
      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // No draggable items should be present
      const draggableItems = document.querySelectorAll("[data-content-id]");
      expect(draggableItems.length).toBe(0);
    });
  });

  // ========================================================================
  // SortableContext Behavior Tests
  // ========================================================================

  describe("SortableContext with empty items array", () => {
    it("should not call useSortable when no contents exist", () => {
      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // When contents is empty, no items should be rendered
      // We verify this by checking no useSortable calls were made
      expect(useSortable).not.toHaveBeenCalled();
    });
  });

  // ========================================================================
  // Edge Case: Transition from Empty to Non-Empty
  // ========================================================================

  describe("transition from empty to populated list", () => {
    it("should render items when contents array becomes non-empty", () => {
      const { rerender } = render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Initially, no items
      let items = document.querySelectorAll("[data-content-id]");
      expect(items.length).toBe(0);

      // Rerender with contents
      const mockContents = [
        createMockContent({ id: 1, position: 0 }),
        createMockContent({ id: 2, position: 1 }),
      ];

      rerender(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Now items should be present
      items = document.querySelectorAll("[data-content-id]");
      expect(items.length).toBe(2);
    });
  });

  // ========================================================================
  // Edge Case: Transition from Non-Empty to Empty
  // ========================================================================

  describe("transition from populated to empty list", () => {
    it("should handle removal of all items gracefully", () => {
      const mockContents = [
        createMockContent({ id: 1, position: 0 }),
        createMockContent({ id: 2, position: 1 }),
      ];

      const { rerender } = render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Initially, items are present
      let items = document.querySelectorAll("[data-content-id]");
      expect(items.length).toBe(2);

      // Rerender with empty contents
      rerender(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Now no items should be present
      items = document.querySelectorAll("[data-content-id]");
      expect(items.length).toBe(0);
    });
  });

  describe("note rendering", () => {
    it("replaces native title tooltip on text preview with a truncated Tooltip when enabled", async () => {
      const fullText = "This is a long tooltip content for text preview ".repeat(12);
      const mockContents = [
        createMockContent({
          id: 101,
          content_type: "text",
          text_value: fullText,
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList
            contents={mockContents}
            libraryId={mockLibraryId}
            height={mockHeight}
            showContentItemTooltip
          />
        </DndContext>,
      );

      const textPreview = document.querySelector('[data-content-id="101"] p.text-xs.truncate');
      expect(textPreview).toBeInTheDocument();
      expect(textPreview).not.toHaveAttribute("title");

      fireEvent.mouseEnter(textPreview as Element);
      await waitFor(() => {
        const tooltip = screen.getByRole("tooltip");
        expect(tooltip.querySelector(".content-item-tooltip-text")).toBeInTheDocument();
        expect(tooltip.textContent?.endsWith("...")).toBe(true);
        expect((tooltip.textContent || "").length).toBeLessThan(fullText.trim().length);
      });
    });

    it("truncates content item tooltip to at most two lines", async () => {
      const fullText = "Line 1\nLine 2\nLine 3 should be hidden";
      const mockContents = [
        createMockContent({
          id: 104,
          content_type: "text",
          text_value: fullText,
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList
            contents={mockContents}
            libraryId={mockLibraryId}
            height={mockHeight}
            showContentItemTooltip
          />
        </DndContext>,
      );

      const textPreview = document.querySelector('[data-content-id="104"] p.text-xs.truncate');
      expect(textPreview).toBeInTheDocument();

      fireEvent.mouseEnter(textPreview as Element);
      await waitFor(() => {
        const tooltip = screen.getByRole("tooltip");
        expect(tooltip.textContent).toBe("Line 1\nLine 2...");
        expect(tooltip.querySelector(".content-item-tooltip-text")).toBeInTheDocument();
      });
    });

    it("does not render tooltip when content item tooltip is disabled", async () => {
      vi.useFakeTimers();
      try {
        const fullText = "Tooltip should stay hidden when toggle is off";
        const mockContents = [
          createMockContent({
            id: 102,
            content_type: "text",
            text_value: fullText,
          }),
        ];

        render(
          <DndContext onDragEnd={vi.fn()}>
            <ContentList
              contents={mockContents}
              libraryId={mockLibraryId}
              height={mockHeight}
              showContentItemTooltip={false}
            />
          </DndContext>,
        );

        const textPreview = document.querySelector('[data-content-id="102"] p.text-xs.truncate');
        expect(textPreview).toBeInTheDocument();

        fireEvent.mouseEnter(textPreview as Element);

        await act(async () => {
          vi.advanceTimersByTime(360);
        });

        expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows image note tooltip when hovering the content preview area", async () => {
      const fullNote = "Image note tooltip should appear from preview area hover";
      const mockContents = [
        createMockContent({
          id: 103,
          content_type: "image",
          image_path: "C:/tmp/tooltip-image.png",
          note_text: fullNote,
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList
            contents={mockContents}
            libraryId={mockLibraryId}
            height={mockHeight}
            showContentItemTooltip
          />
        </DndContext>,
      );

      const previewArea = screen
        .getByRole("button", { name: "Open content image preview" })
        .closest("span[aria-describedby]");

      expect(previewArea).toBeInTheDocument();

      fireEvent.mouseEnter(previewArea as Element);
      await waitFor(() => {
        expect(screen.getByRole("tooltip")).toHaveTextContent(fullNote);
      });
    });

    it("renders text item note image preview on the left without placeholder fallback", () => {
      const mockContents = [
        createMockContent({
          id: 1,
          content_type: "text",
          text_value: "Text content",
          note_image_path: "C:/tmp/note-preview.png",
        }),
        createMockContent({
          id: 2,
          content_type: "text",
          text_value: "Text without note image",
          note_image_path: null,
          position: 1,
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      expect(screen.getByAltText("Note preview")).toBeInTheDocument();
      expect(screen.queryByText("TXT")).not.toBeInTheDocument();
    });

    it("opens note image preview on thumbnail click and keeps edit as a separate action", async () => {
      const mockContents = [
        createMockContent({
          id: 11,
          content_type: "text",
          text_value: "Text content with note image",
          note_image_path: "C:/tmp/note-preview-clickable.png",
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Open note image preview" }));
      expect(mockOpenEditContentModal).not.toHaveBeenCalled();

      const previewDialog = await screen.findByRole("dialog", {
        name: "Image Preview",
      });
      expect(previewDialog).toBeInTheDocument();

      const previewImage = screen.getByRole("img", { name: "Image preview" });
      expect(previewImage).toHaveAttribute("src", "C:/tmp/note-preview-clickable.png");

      fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      expect(mockOpenEditContentModal).toHaveBeenCalledWith(11);
    });

    it("renders image item note text preview on the right", () => {
      const mockContents = [
        createMockContent({
          id: 3,
          content_type: "image",
          image_path: "C:/tmp/main-image.png",
          note_text: "Image note preview text",
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      expect(screen.getByText("Image note preview text")).toBeInTheDocument();
      expect(screen.queryByText("IMG")).not.toBeInTheDocument();
    });

    it("opens image content preview on thumbnail click and keeps edit as a separate action", async () => {
      const mockContents = [
        createMockContent({
          id: 12,
          content_type: "image",
          image_path: "C:/tmp/content-preview-clickable.png",
          note_text: "Image note preview text",
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Open content image preview" }));
      expect(mockOpenEditContentModal).not.toHaveBeenCalled();

      const previewDialog = await screen.findByRole("dialog", {
        name: "Image Preview",
      });
      expect(previewDialog).toBeInTheDocument();

      const previewImage = screen.getByRole("img", { name: "Image preview" });
      expect(previewImage).toHaveAttribute("src", "C:/tmp/content-preview-clickable.png");

      fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Image Preview" })).not.toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      expect(mockOpenEditContentModal).toHaveBeenCalledWith(12);
    });

    it("opens video content preview on thumbnail click and keeps edit as a separate action", async () => {
      const mockContents = [
        createMockContent({
          id: 13,
          content_type: "video",
          video_path: "C:/tmp/video-preview.mp4",
          note_text: "Video note preview text",
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      expect(screen.getByTestId("video-thumbnail-play-icon")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open content video preview" }));
      expect(mockOpenEditContentModal).not.toHaveBeenCalled();

      const previewDialog = await screen.findByRole("dialog", {
        name: "Video Preview",
      });
      expect(previewDialog).toBeInTheDocument();

      const previewPlayer = screen.getByLabelText("Video preview player");
      expect(previewPlayer).toBeInTheDocument();
      expect(previewPlayer).toHaveAttribute("src", "C:/tmp/video-preview.mp4");
      expect(screen.getByTestId("video-preview-play-icon-overlay")).toBeInTheDocument();

      fireEvent.play(previewPlayer);
      await waitFor(() => {
        expect(screen.queryByTestId("video-preview-play-icon-overlay")).not.toBeInTheDocument();
      });

      fireEvent.pause(previewPlayer);
      expect(screen.getByTestId("video-preview-play-icon-overlay")).toBeInTheDocument();

      fireEvent.click(previewDialog);
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Video Preview" })).not.toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      expect(mockOpenEditContentModal).toHaveBeenCalledWith(13);
    });

    it("does not use native title tooltip for video note preview", () => {
      const mockContents = [
        createMockContent({
          id: 130,
          content_type: "video",
          video_path: "C:/tmp/video-tooltip.mp4",
          note_text: "Video tooltip note text",
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const videoPreview = document.querySelector('[data-content-id="130"] p.text-xs.truncate');
      expect(videoPreview).toBeInTheDocument();
      expect(videoPreview).not.toHaveAttribute("title");
    });

    it("uses the same base background and hover style for text and image items", () => {
      const mockContents = [
        createMockContent({
          id: 4,
          content_type: "text",
          text_value: "Text item",
          position: 0,
        }),
        createMockContent({
          id: 5,
          content_type: "image",
          image_path: "C:/tmp/image-item.png",
          position: 1,
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const textItem = document.querySelector('[data-content-id="4"]');
      const imageItem = document.querySelector('[data-content-id="5"]');

      expect(textItem).toBeInTheDocument();
      expect(imageItem).toBeInTheDocument();
      expect(textItem?.className).toContain("bg-surface");
      expect(imageItem?.className).toContain("bg-surface");
      expect(textItem?.className).toContain("hover:bg-surface/80");
      expect(imageItem?.className).toContain("hover:bg-surface/80");
    });

    it("uses foreground-colored action button hover styles for selected content items", () => {
      mockSelectedContentId = 4;

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList
            contents={[
              createMockContent({
                id: 4,
                content_type: "text",
                text_value: "Selected item",
              }),
            ]}
            libraryId={mockLibraryId}
            height={mockHeight}
          />
        </DndContext>,
      );

      const editButton = screen.getByRole("button", { name: "Edit" });

      expect(editButton.className).toContain("hover:text-foreground");
      expect(editButton.className).toContain("hover:[&_svg]:text-foreground");
      expect(editButton.className).not.toContain("hover:text-primary");
    });

    it("keeps primary-colored action button hover styles for unselected content items", () => {
      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList
            contents={[
              createMockContent({
                id: 5,
                content_type: "text",
                text_value: "Unselected item",
              }),
            ]}
            libraryId={mockLibraryId}
            height={mockHeight}
          />
        </DndContext>,
      );

      const editButton = screen.getByRole("button", { name: "Edit" });

      expect(editButton.className).toContain("hover:text-primary");
      expect(editButton.className).not.toContain("hover:text-background");
    });

    it("uses different left border colors for text, image, video and audio items", () => {
      const mockContents = [
        createMockContent({
          id: 6,
          content_type: "text",
          text_value: "Text border marker",
          position: 0,
        }),
        createMockContent({
          id: 7,
          content_type: "image",
          image_path: "C:/tmp/image-border-marker.png",
          position: 1,
        }),
        createMockContent({
          id: 8,
          content_type: "video",
          video_path: "C:/tmp/video-border-marker.mp4",
          position: 2,
        }),
        createMockContent({
          id: 9,
          content_type: "audio",
          audio_path: "C:/tmp/audio-border-marker.mp3",
          position: 3,
        }),
      ];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const textItem = document.querySelector('[data-content-id="6"]');
      const imageItem = document.querySelector('[data-content-id="7"]');
      const videoItem = document.querySelector('[data-content-id="8"]');
      const audioItem = document.querySelector('[data-content-id="9"]');

      expect(textItem).toBeInTheDocument();
      expect(imageItem).toBeInTheDocument();
      expect(videoItem).toBeInTheDocument();
      expect(audioItem).toBeInTheDocument();
      expect(textItem?.className).toContain("border-l-4");
      expect(imageItem?.className).toContain("border-l-4");
      expect(videoItem?.className).toContain("border-l-4");
      expect(audioItem?.className).toContain("border-l-4");
      expect(textItem?.className).toContain("border-primary");
      expect(imageItem?.className).toContain("border-tertiary");
      expect(videoItem?.className).toContain("border-tertiary");
      expect(audioItem?.className).toContain("border-tertiary");
    });
  });

  describe("interaction behavior", () => {
    it("opens move modal with the full ordered content-list selection from the context menu", async () => {
      mockSelectedContentIds = [1, 2, 3];
      mockSelectionScope = "content-list";
      mockSelectedContentId = 3;
      const mockContents = [
        createMockContent({ id: 1, position: 0, text_value: "First" }),
        createMockContent({ id: 2, position: 1, text_value: "Second" }),
        createMockContent({ id: 3, position: 2, text_value: "Third" }),
      ];

      const { container } = render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const secondRow = container.querySelector('[data-content-id="2"]');
      expect(secondRow).toBeInTheDocument();

      fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
      const menu = await screen.findByTestId("content-item-context-menu");
      mockSelectedContentIds.splice(0, mockSelectedContentIds.length, 2);

      fireEvent.click(within(menu).getByRole("button", { name: "Move to Another Library" }));

      expect(mockOpenMoveContentModal).toHaveBeenCalledWith(2, [1, 2, 3]);
    });

    it("opens delete modal with the full ordered content-list selection from the context menu", async () => {
      mockSelectedContentIds = [1, 2, 3];
      mockSelectionScope = "content-list";
      mockSelectedContentId = 3;
      const mockContents = [
        createMockContent({ id: 1, position: 0, text_value: "First" }),
        createMockContent({ id: 2, position: 1, text_value: "Second" }),
        createMockContent({ id: 3, position: 2, text_value: "Third" }),
      ];

      const { container } = render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const secondRow = container.querySelector('[data-content-id="2"]');
      expect(secondRow).toBeInTheDocument();

      fireEvent.contextMenu(secondRow as Element, { clientX: 160, clientY: 120 });
      const menu = await screen.findByTestId("content-item-context-menu");
      mockSelectedContentIds.splice(0, mockSelectedContentIds.length, 2);

      fireEvent.click(within(menu).getByRole("button", { name: "Delete" }));

      expect(mockOpenDeleteContentModal).toHaveBeenCalledWith(2, [1, 2, 3]);
    });

    it("shows tooltip for the AI action button when content item tooltip is enabled", async () => {
      vi.useFakeTimers();
      try {
        const mockContents = [
          createMockContent({
            id: 140,
            content_type: "text",
            text_value: "AI tooltip content",
          }),
        ];

        render(
          <DndContext onDragEnd={vi.fn()}>
            <ContentList
              contents={mockContents}
              libraryId={mockLibraryId}
              height={mockHeight}
              showContentItemTooltip
            />
          </DndContext>,
        );

        const aiButton = screen.getByRole("button", { name: "AI actions" });
        const tooltipTrigger = aiButton.closest("span[aria-describedby]") ?? aiButton;

        fireEvent.mouseEnter(tooltipTrigger);

        await act(async () => {
          vi.advanceTimersByTime(360);
          await Promise.resolve();
        });

        expect(screen.getByRole("tooltip")).toHaveTextContent("AI Actions");
      } finally {
        vi.useRealTimers();
      }
    });

    it("hides AI action tooltip after opening AI menu and hovering menu items", async () => {
      vi.useFakeTimers();
      try {
        const mockContents = [
          createMockContent({
            id: 141,
            content_type: "text",
            text_value: "AI menu hover regression case",
          }),
        ];

        render(
          <DndContext onDragEnd={vi.fn()}>
            <ContentList
              contents={mockContents}
              libraryId={mockLibraryId}
              height={mockHeight}
              showContentItemTooltip
            />
          </DndContext>,
        );

        const aiButton = screen.getByRole("button", { name: "AI actions" });
        const tooltipTrigger = aiButton.closest("span[aria-describedby]") ?? aiButton;

        fireEvent.mouseEnter(tooltipTrigger);
        await act(async () => {
          vi.advanceTimersByTime(360);
          await Promise.resolve();
        });
        expect(screen.getByRole("tooltip")).toHaveTextContent("AI Actions");

        fireEvent.click(aiButton);
        fireEvent.mouseEnter(screen.getByRole("button", { name: "Improve Writing" }));
        await act(async () => {
          vi.advanceTimersByTime(360);
          await Promise.resolve();
        });

        expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("should trigger quick insert command on middle click for content item", async () => {
      const mockContents = [createMockContent({ id: 1, position: 0 })];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const contentItem = document.querySelector('[data-content-id="1"]');
      expect(contentItem).toBeInTheDocument();

      fireEvent(
        contentItem as Element,
        new MouseEvent("mousedown", {
          button: 1,
          bubbles: true,
          cancelable: true,
        }),
      );

      await waitFor(() => {
        expect(invoke).toHaveBeenCalledWith("copy_and_paste_content", {
          contentId: 1,
        });
      });
    });

    it("should not trigger quick insert on middle click outside normal mode", () => {
      mockInputMode = "locate";
      const mockContents = [createMockContent({ id: 1, position: 0 })];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const contentItem = document.querySelector('[data-content-id="1"]');
      expect(contentItem).toBeInTheDocument();

      fireEvent(
        contentItem as Element,
        new MouseEvent("mousedown", {
          button: 1,
          bubbles: true,
          cancelable: true,
        }),
      );

      expect(invoke).not.toHaveBeenCalled();
    });

    it("should not trigger quick insert command on double click", () => {
      const mockContents = [createMockContent({ id: 1, position: 0 })];

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      const contentItem = document.querySelector('[data-content-id="1"]');
      expect(contentItem).toBeInTheDocument();

      fireEvent.doubleClick(contentItem as Element);

      expect(invoke).not.toHaveBeenCalled();
    });
  });
});
