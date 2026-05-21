/**
 * Unit tests for useContentStore
 *
 * Tests cover:
 * - moveContentBetweenLibraries: Cross-library content move logic with optimistic update and rollback
 * - Drag state management: loading and error states
 * - State validation and edge cases
 *
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "./testUtils";
import { useAppStore } from "../store/useAppStore";
import { useContentStore, useContentUiStore } from "../store/useContentStore";
import type { Content } from "../types";

// ============================================================================
// Mocks and Test Setup
// ============================================================================

// Mock Tauri invoke API
const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (command: string, args?: unknown) => mockInvoke(command, args) }));

/**
 * Creates a mock Content object for testing
 * Note: Content type does not have a 'name' field - uses text_value for display
 */
function createMockContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Test text",
    image_path: overrides?.image_path ?? null,
    is_starred: overrides?.is_starred ?? false,
    position: overrides?.position ?? 0,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

// ============================================================================
// Test Suite
// ============================================================================

describe("useContentStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ contents: [], selectedContentId: null });
    useContentStore.setState({
      hoveredContentId: null,
      dragState: { isLoading: false, errorMessage: null },
      lastAddedContentId: null,
    });
  });

  // ========================================================================
  // Initial State Tests
  // ========================================================================

  describe("initial state", () => {
    it("should have empty contents array", () => {
      const { result } = renderHook(() => useContentStore());
      expect(result.current.contents).toEqual([]);
    });

    it("should have null selected content ID", () => {
      const { result } = renderHook(() => useContentStore());
      expect(result.current.selectedContentId).toBeNull();
    });

    it("should have clean drag state", () => {
      const { result } = renderHook(() => useContentStore());
      expect(result.current.dragState).toEqual({ isLoading: false, errorMessage: null });
    });

    it("keeps getState in sync with direct app-store writes", () => {
      act(() => {
        useAppStore.getState().setContents([createMockContent({ id: 42, library_id: 3 })]);
        useAppStore.getState().setSelectedContentId(42);
      });

      expect(useContentStore.getState().selectedContentId).toBe(42);
      expect(useContentStore.getState().contents.map((content) => content.id)).toEqual([42]);
    });
  });

  // ========================================================================
  // Content CRUD Tests
  // ========================================================================

  describe("content operations", () => {
    it("should create content to store", () => {
      const { result } = renderHook(() => useContentStore());
      const newContent = createMockContent({ id: 1, text_value: "New Content" });

      act(() => {
        result.current.createContent(newContent);
      });

      expect(result.current.contents).toHaveLength(1);
      expect(result.current.contents[0]).toEqual(newContent);
    });

    it("should update existing content", () => {
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1, text_value: "Original" });

      act(() => {
        result.current.createContent(content);
        result.current.updateContent(1, { text_value: "Updated" });
      });

      expect(result.current.contents[0].text_value).toBe("Updated");
    });

    it("should remove content by ID", () => {
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1 });

      act(() => {
        result.current.createContent(content);
        result.current.removeContent(1);
      });

      expect(result.current.contents).toHaveLength(0);
    });

    it("should clear selected content ID when removing selected content", () => {
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1 });

      act(() => {
        result.current.createContent(content);
        result.current.setSelectedContentId(1);
        result.current.removeContent(1);
      });

      expect(result.current.selectedContentId).toBeNull();
    });

    it("should delegate selected content writes to useAppStore", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setSelectedContentId(7);
      });

      expect(useAppStore.getState().selectedContentId).toBe(7);
    });
  });

  // ========================================================================
  // Drag State Management Tests
  // ========================================================================

  describe("drag state management", () => {
    it("should have clean drag state initially", () => {
      const { result } = renderHook(() => useContentStore());
      expect(result.current.dragState).toEqual({ isLoading: false, errorMessage: null });
    });

    it("should clear error state", async () => {
      const { result } = renderHook(() => useContentStore());

      // Create content with library_id: 1, then try to move it to library 1 (same library error)
      act(() => {
        result.current.createContent(createMockContent({ id: 1, library_id: 1 }));
      });

      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 1);
      });

      // Verify error is set
      expect(result.current.dragState.errorMessage).toBe("Cannot move content within the same library");

      // Clear the error
      act(() => {
        result.current.clearDragState();
      });

      // Verify error is cleared
      expect(result.current.dragState.errorMessage).toBeNull();
    });

    it("updates selector subscribers when ui-only drag state changes", () => {
      const { result } = renderHook(() => useContentStore((state) => state.dragState));

      act(() => {
        useContentUiStore.getState().setDragState({ isLoading: true, errorMessage: "Moving" });
      });

      expect(result.current).toEqual({ isLoading: true, errorMessage: "Moving" });
    });

    it("updates selector subscribers when ui-only lastAddedContentId changes", () => {
      const { result } = renderHook(() => useContentStore((state) => state.lastAddedContentId));

      act(() => {
        useContentUiStore.getState().setLastAddedContentId(77);
      });

      expect(result.current).toBe(77);
    });
  });

  // ========================================================================
  // moveContentBetweenLibraries Tests
  // ========================================================================

  describe("moveContentBetweenLibraries", () => {
    it("should reject moving content within the same library", async () => {
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1, library_id: 1 });

      act(() => {
        result.current.createContent(content);
      });

      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 1);
      });

      expect(result.current.dragState.errorMessage).toBe("Cannot move content within the same library");
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("should reject when content is not found", async () => {
      const { result } = renderHook(() => useContentStore());

      await act(async () => {
        await result.current.moveContentBetweenLibraries(999, 2);
      });

      expect(result.current.dragState.errorMessage).toBe("Cannot find content to move");
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("should successfully move content between libraries", async () => {
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1, library_id: 1, text_value: "Content to move" });

      // Backend returns content with same text_value (preserves all original fields)
      // but library_id and position are updated
      const movedContent = createMockContent({
        id: 101,
        library_id: 2,
        text_value: "Content to move", // Preserved from original
        position: 0,
        updated_at: Date.now(),
      });

      mockInvoke.mockImplementation((command: string) => {
        if (command === "move_content_to_library") {
          return Promise.resolve(movedContent);
        }

        if (command === "get_contents_bulk") {
          return Promise.resolve([movedContent]);
        }

        return Promise.reject(new Error(`Unexpected command: ${command}`));
      });

      act(() => {
        result.current.createContent(content);
      });

      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 2);
      });

      // Verify mock was called
      expect(mockInvoke).toHaveBeenCalled();

      // Check content was moved in local state
      const movedContentInStore = result.current.contents.find((c: Content) => c.id === 101);
      expect(movedContentInStore?.library_id).toBe(2);
      expect(movedContentInStore?.text_value).toBe("Content to move");
      expect(result.current.contents.find((c: Content) => c.id === 1)).toBeUndefined();
      expect(result.current.dragState.isLoading).toBe(false);
      expect(result.current.dragState.errorMessage).toBeNull();
    });

    it("should update selected content ID if moved content was selected", async () => {
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1, library_id: 1 });

      const movedContent = createMockContent({ id: 101, library_id: 2, position: 0 });

      mockInvoke.mockImplementation((command: string) => {
        if (command === "move_content_to_library") {
          return Promise.resolve(movedContent);
        }

        if (command === "get_contents_bulk") {
          return Promise.resolve([movedContent]);
        }

        return Promise.reject(new Error(`Unexpected command: ${command}`));
      });

      act(() => {
        result.current.createContent(content);
        result.current.setSelectedContentId(1);
      });

      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 2);
      });

      // Selected content ID should still point to moved content
      expect(result.current.selectedContentId).toBe(101);
    });

    it("should batch move contents and reverse API execution to preserve selection order", async () => {
      const { result } = renderHook(() => useContentStore());
      const contentA = createMockContent({ id: 1, library_id: 1, text_value: "A" });
      const contentB = createMockContent({ id: 2, library_id: 1, text_value: "B" });
      const contentC = createMockContent({ id: 3, library_id: 1, text_value: "C" });
      const movedByOriginalId = new Map<number, Content>([
        [1, createMockContent({ id: 101, library_id: 2, text_value: "A", position: 0 })],
        [2, createMockContent({ id: 102, library_id: 2, text_value: "B", position: 1 })],
        [3, createMockContent({ id: 103, library_id: 2, text_value: "C", position: 2 })],
      ]);
      const moveCallOrder: number[] = [];

      mockInvoke.mockImplementation((command: string, args?: { input?: { content_id?: number } }) => {
        if (command === "move_content_to_library") {
          const contentId = args?.input?.content_id;
          if (!contentId) {
            return Promise.reject(new Error("Missing content ID"));
          }
          moveCallOrder.push(contentId);
          return Promise.resolve(movedByOriginalId.get(contentId));
        }

        if (command === "get_contents_bulk") {
          return Promise.resolve(Array.from(movedByOriginalId.values()));
        }

        return Promise.reject(new Error(`Unexpected command: ${command}`));
      });

      act(() => {
        result.current.setContents([contentA, contentB, contentC]);
      });

      await act(async () => {
        await result.current.moveContentsBetweenLibraries([1, 2, 3], 2);
      });

      expect(moveCallOrder).toEqual([3, 2, 1]);
      expect(result.current.contents.map((content) => content.id).sort((a, b) => a - b)).toEqual([101, 102, 103]);
      expect(result.current.dragState.errorMessage).toBeNull();
    });
  });

  // ========================================================================
  // Optimistic Update and Rollback Tests
  // ========================================================================

  describe("optimistic update and rollback", () => {
    // Ensure clean state before each test
    beforeEach(() => {
      const { result } = renderHook(() => useContentStore());
      act(() => {
        result.current.setContents([]);
        result.current.clearDragState();
      });
    });

    it("should rollback to original state when API call fails", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1, library_id: 1, text_value: "Content to move", position: 0 });

      // Create content in source library
      act(() => {
        result.current.createContent(content);
      });

      // Mock API to fail
      mockInvoke.mockRejectedValue(new Error("Network error"));

      // Attempt to move content
      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 2);
      });

      // After failure, content should still be in source library (rollback)
      const contentAfterFailure = result.current.contents.find((c: Content) => c.id === 1);
      expect(contentAfterFailure?.library_id).toBe(1);
      expect(contentAfterFailure?.position).toBe(0);
      expect(result.current.dragState.errorMessage).toBe("Network error");
      expect(result.current.dragState.isLoading).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });

    it("should preserve original content state during optimistic update", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({
        id: 1,
        library_id: 1,
        text_value: "Content to move", // Will be preserved by backend
        is_starred: true,
        position: 5,
      });

      act(() => {
        result.current.createContent(content);
      });

      // Mock API to fail
      mockInvoke.mockRejectedValue(new Error("API error"));

      // Attempt move
      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 2);
      });

      // After rollback, original properties should be preserved
      const contentAfterFailure = result.current.contents.find((c: Content) => c.id === 1);
      expect(contentAfterFailure?.text_value).toBe("Content to move");
      expect(contentAfterFailure?.is_starred).toBe(true);
      expect(contentAfterFailure?.position).toBe(5);
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });

    it("should clear error state and allow retry after failed move", async () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { result } = renderHook(() => useContentStore());
      const content = createMockContent({ id: 1, library_id: 1 });

      act(() => {
        result.current.createContent(content);
      });

      // First attempt fails
      mockInvoke.mockRejectedValue(new Error("Network error"));

      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 2);
      });

      expect(result.current.dragState.errorMessage).toBe("Network error");

      // Second attempt succeeds
      const movedContent = createMockContent({ id: 101, library_id: 2, text_value: "Content to move", position: 0 });
      mockInvoke.mockImplementation((command: string) => {
        if (command === "move_content_to_library") {
          return Promise.resolve(movedContent);
        }

        if (command === "get_contents_bulk") {
          return Promise.resolve([movedContent]);
        }

        return Promise.reject(new Error(`Unexpected command: ${command}`));
      });

      // Clear error and retry
      act(() => {
        result.current.clearDragState();
      });

      await act(async () => {
        await result.current.moveContentBetweenLibraries(1, 2);
      });

      // After retry succeeds, content should be moved
      const movedContentInStore = result.current.contents.find((c: Content) => c.id === 101);
      expect(movedContentInStore?.library_id).toBe(2);
      expect(result.current.dragState.errorMessage).toBeNull();
      expect(consoleErrorSpy).toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  // ========================================================================
  // getSortedContents Tests
  // ========================================================================

  describe("getSortedContents", () => {
    // Isolate state for getSortedContents tests
    beforeEach(() => {
      const { result } = renderHook(() => useContentStore());
      act(() => {
        result.current.setContents([]);
      });
    });

    it("should return starred content first", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setContents([
          createMockContent({ id: 1, is_starred: false, position: 0 }),
          createMockContent({ id: 2, is_starred: true, position: 0 }),
          createMockContent({ id: 3, is_starred: false, position: 1 }),
          createMockContent({ id: 4, is_starred: true, position: 1 }),
        ]);
      });

      const sorted = result.current.getSortedContents();
      expect(sorted[0].is_starred).toBe(true);
      expect(sorted[1].is_starred).toBe(true);
      expect(sorted[2].is_starred).toBe(false);
      expect(sorted[3].is_starred).toBe(false);
    });

    it("should sort by position within starred section", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setContents([
          createMockContent({ id: 1, is_starred: true, position: 1 }),
          createMockContent({ id: 2, is_starred: true, position: 0 }),
        ]);
      });

      const sorted = result.current.getSortedContents();
      expect(sorted[0].id).toBe(2); // Position 0
      expect(sorted[1].id).toBe(1); // Position 1
    });

    it("should sort by position within non-starred section", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setContents([
          createMockContent({ id: 1, is_starred: false, position: 1 }),
          createMockContent({ id: 2, is_starred: false, position: 0 }),
        ]);
      });

      const sorted = result.current.getSortedContents();
      expect(sorted[0].id).toBe(2); // Position 0
      expect(sorted[1].id).toBe(1); // Position 1
    });

    it("should use ascending id to break equal position ties", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setContents([
          createMockContent({ id: 2, is_starred: true, position: 0 }),
          createMockContent({ id: 1, is_starred: true, position: 0 }),
          createMockContent({ id: 4, is_starred: false, position: 0 }),
          createMockContent({ id: 3, is_starred: false, position: 0 }),
        ]);
      });

      const sorted = result.current.getSortedContents();
      expect(sorted.map((content) => content.id)).toEqual([1, 2, 3, 4]);
    });

    it("should return empty array when no contents", () => {
      const { result } = renderHook(() => useContentStore());
      const sorted = result.current.getSortedContents();
      expect(sorted).toEqual([]);
    });
  });

  // ========================================================================
  // Hover State Tests
  // ========================================================================

  describe("hover state", () => {
    it("should set hovered content ID", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setHoveredContentId(5);
      });

      expect(result.current.hoveredContentId).toBe(5);
    });

    it("should clear hovered content ID", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.setHoveredContentId(5);
        result.current.setHoveredContentId(null);
      });

      expect(result.current.hoveredContentId).toBeNull();
    });
  });

  // ========================================================================
  // Library-specific Content Tests
  // ========================================================================

  describe("removeContentsByLibrary", () => {
    it("should remove all contents from a library", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.createContent(createMockContent({ id: 1, library_id: 1 }));
        result.current.createContent(createMockContent({ id: 2, library_id: 1 }));
        result.current.createContent(createMockContent({ id: 3, library_id: 2 }));
        result.current.removeContentsByLibrary(1);
      });

      expect(result.current.contents).toHaveLength(1);
      expect(result.current.contents[0].library_id).toBe(2);
    });

    it("should clear selected content ID if it belongs to deleted library", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.createContent(createMockContent({ id: 1, library_id: 1 }));
        result.current.createContent(createMockContent({ id: 2, library_id: 2 }));
        result.current.setSelectedContentId(1);
        result.current.removeContentsByLibrary(1);
      });

      expect(result.current.selectedContentId).toBeNull();
    });

    it("should preserve selected content ID from different library", () => {
      const { result } = renderHook(() => useContentStore());

      act(() => {
        result.current.createContent(createMockContent({ id: 1, library_id: 1 }));
        result.current.createContent(createMockContent({ id: 2, library_id: 2 }));
        result.current.setSelectedContentId(2);
        result.current.removeContentsByLibrary(1);
      });

      expect(result.current.selectedContentId).toBe(2);
    });
  });

  // ========================================================================
  // Store subscription resilience Tests
  // ========================================================================

  describe("store subscription resilience", () => {
    it("survives rapid store updates without sync failures", () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      // Perform rapid sequential updates — any throw in the subscription
      // would break the sync chain and cause subsequent updates to be missed.
      act(() => {
        useAppStore.getState().setContents([createMockContent({ id: 1, library_id: 1 })]);
      });
      expect(useContentStore.getState().contents).toHaveLength(1);

      act(() => {
        useAppStore
          .getState()
          .setContents([
            createMockContent({ id: 1, library_id: 1 }),
            createMockContent({ id: 2, library_id: 1 }),
            createMockContent({ id: 3, library_id: 2 }),
          ]);
      });
      expect(useContentStore.getState().contents).toHaveLength(3);

      act(() => {
        useAppStore.getState().setContents([]);
      });
      expect(useContentStore.getState().contents).toHaveLength(0);

      // No subscription sync errors should have occurred
      expect(consoleErrorSpy).not.toHaveBeenCalledWith(
        "[useContentStore] Store subscription sync failed:",
        expect.anything(),
      );

      consoleErrorSpy.mockRestore();
    });

    it("syncs selectedContentId changes through the subscription bridge", () => {
      const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      act(() => {
        useAppStore.getState().setContents([createMockContent({ id: 1, library_id: 1 })]);
        useAppStore.getState().setSelectedContentId(1);
      });

      expect(useContentStore.getState().selectedContentId).toBe(1);

      act(() => {
        useAppStore.getState().setSelectedContentId(null);
      });

      expect(useContentStore.getState().selectedContentId).toBeNull();
      expect(consoleErrorSpy).not.toHaveBeenCalledWith(
        "[useContentStore] Store subscription sync failed:",
        expect.anything(),
      );

      consoleErrorSpy.mockRestore();
    });
  });
});
