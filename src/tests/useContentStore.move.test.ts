import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Content } from "../types";
import { useContentUiStore } from "../store/useContentStore";
import { useContentDataStore, moveContentsBetweenLibraries } from "../store/useContentDataStore";
import { moveContentToLibrary, getContentsBulk } from "../api";
import { createContent } from "./helpers/contentFactory";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, moveContentToLibrary: vi.fn(), getContentsBulk: vi.fn() };
});

const mockMoveContentToLibrary = vi.mocked(moveContentToLibrary);
const mockGetContentsBulk = vi.mocked(getContentsBulk);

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
    useContentUiStore.getState().setHoveredContentId(asContentId(42));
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
    useContentUiStore.getState().setLastAddedContentId(asContentId(99));
    expect(useContentUiStore.getState().lastAddedContentId).toBe(99);
    useContentUiStore.getState().clearLastAddedContentId();
    expect(useContentUiStore.getState().lastAddedContentId).toBeNull();
  });

  it("sets and clears shared swap content IDs", () => {
    useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(10));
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
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await moveContentsBetweenLibraries([], 2);
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("deduplicates content IDs", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);
    mockMoveContentToLibrary.mockResolvedValue({ ...content, library_id: asLibraryId(2) });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: asLibraryId(2) }]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(1), asContentId(1)], asLibraryId(2));

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(1);
  });

  it("reports error when content not found", async () => {
    useContentDataStore.getState().setContents([]);

    const result = await moveContentsBetweenLibraries([asContentId(999)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "not-found", message: "Cannot find content to move" });
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("reports error when content is already in target library", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([content]);

    const result = await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "same-library", message: "Cannot move content within the same library" });
    expect(mockMoveContentToLibrary).not.toHaveBeenCalled();
  });

  it("reports error for multi-select already in target library", async () => {
    const c1 = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    const c2 = createContent({ id: asContentId(2), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([c1, c2]);

    const result = await moveContentsBetweenLibraries([asContentId(1), asContentId(2)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "same-library", message: "Selected content is already in the target library" });
  });

  it("successfully moves a single content to another library", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const movedContent = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    const result = await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({ ok: true });
    expect(mockMoveContentToLibrary).toHaveBeenCalledWith(1, 2);
    expect(useContentDataStore.getState().contents).toEqual([movedContent]);
    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("optimistically updates contents before API call completes", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    let resolveMove: (value: Content) => void;
    mockMoveContentToLibrary.mockReturnValue(
      new Promise((resolve) => {
        resolveMove = resolve;
      }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    const movePromise = moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Optimistic update should be applied immediately
    expect(useContentDataStore.getState().contents[0].library_id).toBe(2);

    resolveMove!(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    await movePromise;
  });

  it("rolls back on API failure and refreshes from backend", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockRejectedValue(new Error("API error"));
    mockGetContentsBulk.mockResolvedValue([content]);

    const result = await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().contents[0].library_id).toBe(1);
    expect(result).toEqual({ ok: false, reason: "api-error", message: "API error" });
  });

  it("falls back to original contents when both API and refresh fail", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockRejectedValue(new Error("API error"));
    mockGetContentsBulk.mockRejectedValue(new Error("Refresh error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().contents[0].library_id).toBe(1);
    expect(result).toEqual({ ok: false, reason: "api-error", message: "API error" });

    consoleSpy.mockRestore();
  });

  it("remaps selectedContentId to moved content's new ID", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const movedContent = createContent({ id: asContentId(100), library_id: asLibraryId(2) }); // backend assigns new ID
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBe(100);
  });

  it("falls back to fallback contents when refresh fails after successful move", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const movedContent = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockRejectedValue(new Error("Refresh error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Should use moved content as fallback
    expect(useContentDataStore.getState().contents).toEqual([movedContent]);

    consoleSpy.mockRestore();
  });

  it("moves multiple contents in reverse order", async () => {
    const c1 = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const c2 = createContent({ id: asContentId(2), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([c1, c2]);

    mockMoveContentToLibrary
      .mockResolvedValueOnce(createContent({ id: asContentId(2), library_id: asLibraryId(2) }))
      .mockResolvedValueOnce(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    mockGetContentsBulk.mockResolvedValue([
      createContent({ id: asContentId(1), library_id: asLibraryId(2) }),
      createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
    ]);

    await moveContentsBetweenLibraries([asContentId(1), asContentId(2)], asLibraryId(2));

    // Reverse order: 2 first, then 1
    expect(mockMoveContentToLibrary).toHaveBeenNthCalledWith(1, 2, 2);
    expect(mockMoveContentToLibrary).toHaveBeenNthCalledWith(2, 1, 2);
  });

  it("guards against concurrent moves of the same content", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    // First move is in-flight (never resolves)
    let resolveFirst: (value: Content) => void;
    mockMoveContentToLibrary.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    const firstMove = moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Second move of same content should be blocked
    const result = await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(3));

    expect(result).toEqual({ ok: false, reason: "in-flight", message: "Move operation is already in progress" });

    // Clean up the first move
    resolveFirst!(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    await firstMove;
  });

  it("clears inFlight guard after move completes", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(1), library_id: asLibraryId(2) })]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Should be able to move again
    useContentDataStore.getState().setContents([createContent({ id: asContentId(1), library_id: asLibraryId(2) })]);
    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(3) }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(1), library_id: asLibraryId(3) })]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(3));

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(2);
  });

  it("clears inFlight guard even when move fails", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockMoveContentToLibrary.mockRejectedValue(new Error("fail"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    // Should be able to move again after failure
    mockMoveContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(1), library_id: asLibraryId(2) })]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(mockMoveContentToLibrary).toHaveBeenCalledTimes(2);
  });

  it("recovers selectedContentId on rollback when content still exists", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockMoveContentToLibrary.mockRejectedValue(new Error("fail"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("keeps selectedContentId on rollback when content still exists in recovered state", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockMoveContentToLibrary.mockRejectedValue(new Error("fail"));
    // mergeRefreshedLibrariesContents(originalContents, []) returns originalContents unchanged
    mockGetContentsBulk.mockResolvedValue([]);

    await moveContentsBetweenLibraries([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });
});
