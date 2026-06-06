import { beforeEach, describe, expect, it, vi } from "vitest";
import { moveContentsBetweenLibraries, useContentUiStore } from "../store/useContentStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { moveContentToLibrary, getContentsBulk } from "../api/tauri";
import type { Content } from "../types";

vi.mock("../api/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/tauri")>();
  return { ...actual, moveContentToLibrary: vi.fn(), getContentsBulk: vi.fn() };
});

const mockMoveContentToLibrary = vi.mocked(moveContentToLibrary);
const mockGetContentsBulk = vi.mocked(getContentsBulk);

function createContent(overrides?: Partial<Content>): Content {
  return {
    id: overrides?.id ?? 1,
    library_id: overrides?.library_id ?? 1,
    content_type: overrides?.content_type ?? "text",
    text_value: overrides?.text_value ?? "Content",
    image_path: overrides?.image_path ?? null,
    position: overrides?.position ?? 0,
    is_starred: overrides?.is_starred ?? false,
    created_at: overrides?.created_at ?? Date.now(),
    updated_at: overrides?.updated_at ?? Date.now(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
  useContentUiStore.setState({
    hoveredContentId: null,
    moveState: { isLoading: false, errorMessage: null },
    lastAddedContentId: null,
    sharedSwapContentIds: [],
    sharedSwapSourceLibraryId: null,
  });
});

// ---------------------------------------------------------------------------
// useContentUiStore — simple state actions
// ---------------------------------------------------------------------------
describe("useContentUiStore", () => {
  it("sets and clears hovered content ID", () => {
    useContentUiStore.getState().setHoveredContentId(42);
    expect(useContentUiStore.getState().hoveredContentId).toBe(42);
    useContentUiStore.getState().setHoveredContentId(null);
    expect(useContentUiStore.getState().hoveredContentId).toBeNull();
  });

  it("sets and clears move state", () => {
    useContentUiStore.getState().setMoveState({ isLoading: true, errorMessage: null });
    expect(useContentUiStore.getState().moveState).toEqual({ isLoading: true, errorMessage: null });
    useContentUiStore.getState().clearMoveState();
    expect(useContentUiStore.getState().moveState).toEqual({ isLoading: false, errorMessage: null });
  });

  it("sets and clears last added content ID", () => {
    useContentUiStore.getState().setLastAddedContentId(99);
    expect(useContentUiStore.getState().lastAddedContentId).toBe(99);
    useContentUiStore.getState().clearLastAddedContentId();
    expect(useContentUiStore.getState().lastAddedContentId).toBeNull();
  });

  it("sets and clears shared swap content IDs", () => {
    useContentUiStore.getState().setSharedSwapContentIds([1, 2], 10);
    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1, 2]);
    expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBe(10);
    useContentUiStore.getState().clearSharedSwapContentIds();
    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// moveContentsBetweenLibraries — complex optimistic move logic
// ---------------------------------------------------------------------------
describe("moveContentsBetweenLibraries", () => {
  it("does nothing for empty input", async () => {
    await moveContentsBetweenLibraries([], 2);
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("deduplicates content IDs", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);
    mockMoveContentToLibrary.mockResolvedValue({ ...content, library_id: 2 });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: 2 }]);

    await moveContentsBetweenLibraries([1, 1, 1], 2);

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(1);
  });

  it("reports error when content not found", async () => {
    useContentDataStore.getState().setContents([]);

    await moveContentsBetweenLibraries([999], 2);

    expect(useContentUiStore.getState().moveState.errorMessage).toBe("Cannot find content to move");
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("reports error when content is already in target library", async () => {
    const content = createContent({ id: 1, library_id: 2 });
    useContentDataStore.getState().setContents([content]);

    await moveContentsBetweenLibraries([1], 2);

    expect(useContentUiStore.getState().moveState.errorMessage).toBe("Cannot move content within the same library");
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("reports error for multi-select already in target library", async () => {
    const c1 = createContent({ id: 1, library_id: 2 });
    const c2 = createContent({ id: 2, library_id: 2 });
    useContentDataStore.getState().setContents([c1, c2]);

    await moveContentsBetweenLibraries([1, 2], 2);

    expect(useContentUiStore.getState().moveState.errorMessage).toBe(
      "Selected content is already in the target library",
    );
  });

  it("successfully moves a single content to another library", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    const movedContent = createContent({ id: 1, library_id: 2 });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(1);

    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await moveContentsBetweenLibraries([1], 2);

    expect(mockMoveContentToLibrary).toHaveBeenCalledWith(1, 2);
    expect(useContentDataStore.getState().contents).toEqual([movedContent]);
    expect(useContentDataStore.getState().selectedContentId).toBe(1);
    expect(useContentUiStore.getState().moveState).toEqual({ isLoading: false, errorMessage: null });
  });

  it("optimistically updates contents before API call completes", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);

    let resolveMove: (value: Content) => void;
    mockMoveContentToLibrary.mockReturnValue(
      new Promise((resolve) => {
        resolveMove = resolve;
      }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    const movePromise = moveContentsBetweenLibraries([1], 2);

    // Optimistic update should be applied immediately
    expect(useContentDataStore.getState().contents[0].library_id).toBe(2);
    expect(useContentUiStore.getState().moveState.isLoading).toBe(true);

    resolveMove!(createContent({ id: 1, library_id: 2 }));
    await movePromise;
  });

  it("rolls back on API failure and refreshes from backend", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockRejectedValue(new Error("API error"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await moveContentsBetweenLibraries([1], 2);

    expect(useContentDataStore.getState().contents[0].library_id).toBe(1);
    expect(useContentUiStore.getState().moveState.errorMessage).toBe("API error");
  });

  it("falls back to original contents when both API and refresh fail", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockRejectedValue(new Error("API error"));
    mockGetContentsBulk.mockRejectedValue(new Error("Refresh error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await moveContentsBetweenLibraries([1], 2);

    expect(useContentDataStore.getState().contents[0].library_id).toBe(1);
    expect(useContentUiStore.getState().moveState.errorMessage).toBe("API error");

    consoleSpy.mockRestore();
  });

  it("remaps selectedContentId to moved content's new ID", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    const movedContent = createContent({ id: 100, library_id: 2 }); // backend assigns new ID
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(1);

    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await moveContentsBetweenLibraries([1], 2);

    expect(useContentDataStore.getState().selectedContentId).toBe(100);
  });

  it("falls back to fallback contents when refresh fails after successful move", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    const movedContent = createContent({ id: 1, library_id: 2 });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockRejectedValue(new Error("Refresh error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await moveContentsBetweenLibraries([1], 2);

    // Should use moved content as fallback
    expect(useContentDataStore.getState().contents).toEqual([movedContent]);

    consoleSpy.mockRestore();
  });

  it("moves multiple contents in reverse order", async () => {
    const c1 = createContent({ id: 1, library_id: 1 });
    const c2 = createContent({ id: 2, library_id: 1 });
    useContentDataStore.getState().setContents([c1, c2]);

    mockMoveContentToLibrary
      .mockResolvedValueOnce(createContent({ id: 2, library_id: 2 }))
      .mockResolvedValueOnce(createContent({ id: 1, library_id: 2 }));
    mockGetContentsBulk.mockResolvedValue([
      createContent({ id: 1, library_id: 2 }),
      createContent({ id: 2, library_id: 2 }),
    ]);

    await moveContentsBetweenLibraries([1, 2], 2);

    // Reverse order: 2 first, then 1
    expect(mockMoveContentToLibrary).toHaveBeenNthCalledWith(1, 2, 2);
    expect(mockMoveContentToLibrary).toHaveBeenNthCalledWith(2, 1, 2);
  });

  it("guards against concurrent moves of the same content", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);

    // First move is in-flight (never resolves)
    let resolveFirst: (value: Content) => void;
    mockMoveContentToLibrary.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    const firstMove = moveContentsBetweenLibraries([1], 2);

    // Second move of same content should be blocked
    await moveContentsBetweenLibraries([1], 3);

    expect(useContentUiStore.getState().moveState.errorMessage).toBe("Move operation is already in progress");

    // Clean up the first move
    resolveFirst!(createContent({ id: 1, library_id: 2 }));
    await firstMove;
  });

  it("clears inFlight guard after move completes", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: 1, library_id: 2 }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: 1, library_id: 2 })]);

    await moveContentsBetweenLibraries([1], 2);

    // Should be able to move again
    useContentDataStore.getState().setContents([createContent({ id: 1, library_id: 2 })]);
    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: 1, library_id: 3 }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: 1, library_id: 3 })]);

    await moveContentsBetweenLibraries([1], 3);

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(2);
  });

  it("clears inFlight guard even when move fails", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockRejectedValue(new Error("fail"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await moveContentsBetweenLibraries([1], 2);

    // Should be able to move again after failure
    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: 1, library_id: 2 }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: 1, library_id: 2 })]);

    await moveContentsBetweenLibraries([1], 2);

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(2);
  });

  it("recovers selectedContentId on rollback when content still exists", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(1);

    mockMoveContentToLibrary.mockRejectedValue(new Error("fail"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await moveContentsBetweenLibraries([1], 2);

    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("keeps selectedContentId on rollback when content still exists in recovered state", async () => {
    const content = createContent({ id: 1, library_id: 1 });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(1);

    mockMoveContentToLibrary.mockRejectedValue(new Error("fail"));
    // mergeRefreshedLibrariesContents(originalContents, []) returns originalContents unchanged
    mockGetContentsBulk.mockResolvedValue([]);

    await moveContentsBetweenLibraries([1], 2);

    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });
});
