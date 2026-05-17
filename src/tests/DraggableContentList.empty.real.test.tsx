/**
 * Real Empty List Tests for ContentList (with actual DnD Kit)
 *
 * These tests use the actual @dnd-kit libraries to verify real behavior
 * instead of mocking, to ensure we catch actual issues.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "./testUtils";
import { ContentList } from "../components/ContentList";
import { DndContext } from "@dnd-kit/core";
import type { Content } from "../types";

// ============================================================================
// Mocks
// ============================================================================
const mockDropPlacementStore = {
  setProjectedDropPlacement: vi.fn(),
  clearProjectedDropPlacement: vi.fn(),
};
const mockSelectionState = {
  selectedContentIds: [] as number[],
  selectionScope: null as "content-list" | "search-results" | null,
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

const mockContentStoreState = {
  contents: [],
  selectedContentId: null,
  hoveredContentId: null,
  dragState: { isLoading: false, errorMessage: null },
  lastAddedContentId: null,
  setContents: vi.fn(),
  createContent: vi.fn(),
  updateContent: vi.fn(),
  removeContent: vi.fn(),
  removeContentsByLibrary: vi.fn(),
  reorderContents: vi.fn(),
  setSelectedContentId: vi.fn(),
  setHoveredContentId: vi.fn(),
  clearDragState: vi.fn(),
  setLastAddedContentId: vi.fn(),
  clearLastAddedContentId: vi.fn(),
  getSortedContents: vi.fn(() => []),
};

// Mock store hooks
vi.mock("../store", () => ({
  useContentStore: vi.fn((selector?: (state: typeof mockContentStoreState) => unknown) => {
    if (selector) return selector(mockContentStoreState);
    return mockContentStoreState;
  }),
  useModalStore: vi.fn(
    (
      selector?: (state: {
        openEditContentModal: (...args: unknown[]) => unknown;
        openMoveContentModal: (...args: unknown[]) => unknown;
        openDeleteContentModal: (...args: unknown[]) => unknown;
      }) => unknown,
    ) => {
      const state = {
        openEditContentModal: vi.fn(),
        openMoveContentModal: vi.fn(),
        openDeleteContentModal: vi.fn(),
      };
      return selector ? selector(state) : state;
    },
  ),
  useAppStore: vi.fn(() => ({
    theme: "light",
    inputMode: "normal",
  })),
  useProjectedDropPlacementStore: vi.fn(
    (selector: (state: typeof mockDropPlacementStore) => unknown) =>
      selector(mockDropPlacementStore),
  ),
  useSelectionStore: vi.fn((selector?: (state: typeof mockSelectionState) => unknown) => {
    return selector ? selector(mockSelectionState) : mockSelectionState;
  }),
  useContentDragSelectionStore: vi.fn(() => ({
    draggedContentIds: [] as number[],
    sourceLibraryId: null as number | null,
  })),
  useContentSortMode: () => "manual",
  useContentSortDirection: () => "asc",
  useUIActions: () => ({ setContentSortMode: vi.fn() }),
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
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

// ============================================================================
// Test Suite
// ============================================================================

describe("ContentList - Empty List (Real DnD)", () => {
  const mockLibraryId = 1;
  const mockHeight = 400;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectionState.selectedContentIds = [];
    mockSelectionState.selectionScope = null;
  });

  // ========================================================================
  // Empty Array Behavior Tests
  // ========================================================================

  describe("SortableContext with empty items array", () => {
    it("should render SortableContext with empty items array without throwing", () => {
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Should not have logged any errors
      expect(consoleSpy).not.toHaveBeenCalled();

      // Component should still render
      const scrollContainer = document.querySelector(".overflow-y-auto");
      expect(scrollContainer).toBeInTheDocument();

      consoleSpy.mockRestore();
    });

    it("should render correctly when transitioning from non-empty to empty", () => {
      const mockContents = [createMockContent({ id: 1, position: 0 })];

      const { rerender } = render(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={mockContents} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Initially has one item
      let items = document.querySelectorAll("[data-content-id]");
      expect(items.length).toBe(1);

      // Transition to empty
      rerender(
        <DndContext onDragEnd={vi.fn()}>
          <ContentList contents={[]} libraryId={mockLibraryId} height={mockHeight} />
        </DndContext>,
      );

      // Now should have no items
      items = document.querySelectorAll("[data-content-id]");
      expect(items.length).toBe(0);

      // Should not have thrown
      const scrollContainer = document.querySelector(".overflow-y-auto");
      expect(scrollContainer).toBeInTheDocument();
    });
  });
});
