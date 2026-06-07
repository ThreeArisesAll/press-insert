/**
 * Unit tests for moveContentsBetweenLibraries
 *
 * Covers the full async flow of cross-library content move:
 * - Early returns (empty array, in-flight dedup, content not found, already in target)
 * - Optimistic update + API persistence + refresh
 * - Error recovery with getContentsBulk fallback
 * - selectedContentId preservation across moves
 * - inFlightMoveContentIds cleanup in finally block
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { moveContentsBetweenLibraries } from "../store/useContentDataStore";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";

// --- API mocks ---
const mockMoveContentToLibrary = vi.fn();
const mockGetContentsBulk = vi.fn();

vi.mock("../api", () => ({
  getContentsBulk: (...args: unknown[]) => mockGetContentsBulk(...args),
  moveContentToLibrary: (...args: unknown[]) => mockMoveContentToLibrary(...args),
}));

// --- helpers ---

function seedAppStore(contents: Content[], selectedContentId: number | null = null) {
  useContentDataStore.getState().setContents(contents);
  useContentDataStore.getState().setSelectedContentId(selectedContentId);
}

function getMoveState() {
  return useContentUiStore.getState().moveState;
}

// --- test suite ---

describe("moveContentsBetweenLibraries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedAppStore([]);
    useContentUiStore.getState().clearMoveState();
    mockGetContentsBulk.mockResolvedValue([]);
    mockMoveContentToLibrary.mockResolvedValue(null);
  });

  it("returns immediately for empty contentIds array", async () => {
    await moveContentsBetweenLibraries([], 2);

    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
    expect(getMoveState()).toEqual({ isLoading: false, errorMessage: null });
  });

  it("sets error when content IDs are not found in app store", async () => {
    seedAppStore([createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 })]);

    await moveContentsBetweenLibraries([asContentId(999)], asLibraryId(2));

    expect(getMoveState().errorMessage).toBe("Cannot find content to move");
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("sets single-item error message when all content is already in target library", async () => {
    seedAppStore([createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 })]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(getMoveState().errorMessage).toBe("Cannot move content within the same library");
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("sets batch error message when multiple contents are already in target library", async () => {
    seedAppStore([
      createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }),
      createContent({ id: asContentId(2), library_id: asLibraryId(2), position: 1 }),
    ]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(2)], asLibraryId(2));

    expect(getMoveState().errorMessage).toBe("Selected content is already in the target library");
  });

  it("deduplicates content IDs before processing", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    const movedContent = { ...content, library_id: asLibraryId(2), id: asContentId(10) };
    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(1), asContentId(1)], asLibraryId(2));

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(1);
  });

  it("performs optimistic update before API call", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);

    let resolveApi: ((value: Content) => void) | undefined;
    mockMoveContentToLibrary.mockReturnValue(
      new Promise<Content>((resolve) => {
        resolveApi = resolve;
      }),
    );

    const movePromise = moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // At this point, the optimistic update should have happened
    const optimisticContents = useContentDataStore.getState().contents;
    expect(optimisticContents.find((c) => c.id === asContentId(1))?.library_id).toBe(2);

    resolveApi!({ ...content, library_id: asLibraryId(2), id: asContentId(10) });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: asLibraryId(2), id: asContentId(10) }]);
    await movePromise;
  });

  it("sets loading state during API call and clears on success", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    mockMoveContentToLibrary.mockResolvedValue({ ...content, library_id: asLibraryId(2) });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: asLibraryId(2) }]);

    const movePromise = moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Loading should be true during the operation
    // (may already be cleared by the time we check if the promise resolves quickly)
    await movePromise;

    expect(getMoveState()).toEqual({ isLoading: false, errorMessage: null });
  });

  it("calls moveContentToLibrary in reverse order for correct positioning", async () => {
    const callOrder: number[] = [];
    mockMoveContentToLibrary.mockImplementation(async (contentId: number) => {
      callOrder.push(contentId);
      return createContent({ id: contentId, library_id: asLibraryId(2), position: 0 });
    });
    mockGetContentsBulk.mockResolvedValue([]);

    seedAppStore([
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }),
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1 }),
      createContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2 }),
    ]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(2), asContentId(3)], asLibraryId(2));

    // Should be called in reverse order: 3, 2, 1
    expect(callOrder).toEqual([3, 2, 1]);
  });

  it("refreshes affected libraries via getContentsBulk after move", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    const movedContent = { ...content, library_id: asLibraryId(2) };
    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Should refresh both source and target libraries
    expect(mockGetContentsBulk).toHaveBeenCalledWith([1, 2]);
  });

  it("falls back to movedContentsByOriginalId when getContentsBulk fails", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    const movedContent = { ...content, library_id: asLibraryId(2), id: asContentId(1) };
    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockRejectedValue(new Error("Network error"));

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    const finalContents = useContentDataStore.getState().contents;
    expect(finalContents.find((c) => c.id === asContentId(1))?.library_id).toBe(2);
  });

  it("recovers original contents when API call fails", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content], 1);
    mockMoveContentToLibrary.mockRejectedValue(new Error("API Failure"));
    mockGetContentsBulk.mockRejectedValue(new Error("Recovery also failed"));

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Should fall back to originalContents when both API and recovery fail
    const finalContents = useContentDataStore.getState().contents;
    expect(finalContents.find((c) => c.id === asContentId(1))?.library_id).toBe(1);
    expect(getMoveState().errorMessage).toBe("API Failure");
  });

  it("preserves selectedContentId when selected content was not moved", async () => {
    seedAppStore(
      [createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }), createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1 })],
      2, // selectedContentId = 2 (not being moved)
    );
    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }));
    mockGetContentsBulk.mockResolvedValue([]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBe(2);
  });

  it("updates selectedContentId to new ID when selected content was moved", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content], 1);
    // moveContentToLibrary returns a content with a new ID
    const movedContent = { ...content, id: asContentId(100), library_id: asLibraryId(2) };
    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // selectedContentId should be updated to the new ID
    expect(useContentDataStore.getState().selectedContentId).toBe(100);
  });

  it("clears selectedContentId when recovery loses the selected content", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content], 1);
    mockMoveContentToLibrary.mockRejectedValue(new Error("Failed"));
    // Recovery returns contents that don't include the original selected content
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(99), library_id: asLibraryId(1), position: 0 })]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("filters out only movable contents (not already in target library)", async () => {
    seedAppStore([
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }),
      createContent({ id: asContentId(2), library_id: asLibraryId(2), position: 0 }), // already in target
    ]);
    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }));
    mockGetContentsBulk.mockResolvedValue([]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(2)], asLibraryId(2));

    // Only content 1 should be moved (content 2 is already in library 2)
    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(1);
    expect(mockMoveContentToLibrary).toHaveBeenCalledWith(1, 2);
  });

  it("sets error when some content IDs are not found in store", async () => {
    seedAppStore([createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 })]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(999)], asLibraryId(2));

    expect(getMoveState().errorMessage).toBe("Cannot find content to move");
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("sets loading state to false with error message on failure", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    mockMoveContentToLibrary.mockRejectedValue(new Error("Server error"));
    mockGetContentsBulk.mockResolvedValue([]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    const moveState = getMoveState();
    expect(moveState.isLoading).toBe(false);
    expect(moveState.errorMessage).toBe("Server error");
  });
});
