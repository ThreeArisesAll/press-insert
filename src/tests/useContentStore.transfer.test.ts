import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Content } from "../types";
import { useContentUiStore } from "../store/useContentStore";
import { useContentDataStore, transferContentsToLibrary } from "../store/useContentDataStore";
import { transferContentToLibrary, getContentsBulk } from "../api";
import { createContent } from "./helpers/contentFactory";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, transferContentToLibrary: vi.fn(), getContentsBulk: vi.fn() };
});

const mockTransferContentToLibrary = vi.mocked(transferContentToLibrary);
const mockGetContentsBulk = vi.mocked(getContentsBulk);

beforeEach(() => {
  vi.clearAllMocks();
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
  useContentUiStore.setState({
    hoveredContentId: null,
    transferState: { isLoading: false, errorMessage: null },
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

  it("sets and clears transfer state", () => {
    useContentUiStore.getState().setTransferState({ isLoading: true, errorMessage: null });
    expect(useContentUiStore.getState().transferState).toEqual({ isLoading: true, errorMessage: null });
    useContentUiStore.getState().clearTransferState();
    expect(useContentUiStore.getState().transferState).toEqual({ isLoading: false, errorMessage: null });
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
// transferContentsToLibrary — complex optimistic transfer logic
// ---------------------------------------------------------------------------
describe("transferContentsToLibrary", () => {
  it("does nothing for empty input", async () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await transferContentsToLibrary([], 2);
    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
  });

  it("deduplicates content IDs", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);
    mockTransferContentToLibrary.mockResolvedValue({ ...content, library_id: asLibraryId(2) });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: asLibraryId(2) }]);

    await transferContentsToLibrary([asContentId(1), asContentId(1), asContentId(1)], asLibraryId(2));

    expect(mockTransferContentToLibrary).toHaveBeenCalledTimes(1);
  });

  it("reports error when content not found", async () => {
    useContentDataStore.getState().setContents([]);

    const result = await transferContentsToLibrary([asContentId(999)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "not-found", message: "Cannot find content to transfer" });
    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
  });

  it("reports error when content is already in target library", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([content]);

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({
      ok: false,
      reason: "same-library",
      message: "Cannot transfer content within the same library",
    });
    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
  });

  it("reports error for multi-select already in target library", async () => {
    const c1 = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    const c2 = createContent({ id: asContentId(2), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([c1, c2]);

    const result = await transferContentsToLibrary([asContentId(1), asContentId(2)], asLibraryId(2));

    expect(result).toEqual({
      ok: false,
      reason: "same-library",
      message: "Selected content is already in the target library",
    });
  });

  it("successfully moves a single content to another library", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const movedContent = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({ ok: true });
    expect(mockTransferContentToLibrary).toHaveBeenCalledWith(1, 2);
    expect(useContentDataStore.getState().contents).toEqual([movedContent]);
    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("optimistically updates contents before API call completes", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    let resolveMove: (value: Content) => void;
    mockTransferContentToLibrary.mockReturnValue(
      new Promise((resolve) => {
        resolveMove = resolve;
      }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    const movePromise = transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Optimistic update should be applied immediately
    expect(useContentDataStore.getState().contents[0].library_id).toBe(2);

    resolveMove!(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    await movePromise;
  });

  it("rolls back on API failure and refreshes from backend", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockTransferContentToLibrary.mockRejectedValue(new Error("API error"));
    mockGetContentsBulk.mockResolvedValue([content]);

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().contents[0].library_id).toBe(1);
    expect(result).toEqual({ ok: false, reason: "api-error", message: "API error" });
  });

  it("falls back to original contents when both API and refresh fail", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockTransferContentToLibrary.mockRejectedValue(new Error("API error"));
    mockGetContentsBulk.mockRejectedValue(new Error("Refresh error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().contents[0].library_id).toBe(1);
    expect(result).toEqual({ ok: false, reason: "api-error", message: "API error" });

    consoleSpy.mockRestore();
  });

  it("clears selectedContentId when moved content gets a new ID", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const movedContent = createContent({ id: asContentId(100), library_id: asLibraryId(2) }); // backend assigns new ID
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // selectedContentId should be null — we intentionally do NOT remap to the new ID
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("falls back to fallback contents when refresh fails after successful move", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const movedContent = createContent({ id: asContentId(1), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([content]);

    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockRejectedValue(new Error("Refresh error"));

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Should use moved content as fallback
    expect(useContentDataStore.getState().contents).toEqual([movedContent]);

    consoleSpy.mockRestore();
  });

  it("moves multiple contents in reverse order", async () => {
    const c1 = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const c2 = createContent({ id: asContentId(2), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([c1, c2]);

    mockTransferContentToLibrary
      .mockResolvedValueOnce(createContent({ id: asContentId(2), library_id: asLibraryId(2) }))
      .mockResolvedValueOnce(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    mockGetContentsBulk.mockResolvedValue([
      createContent({ id: asContentId(1), library_id: asLibraryId(2) }),
      createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
    ]);

    await transferContentsToLibrary([asContentId(1), asContentId(2)], asLibraryId(2));

    // Reverse order: 2 first, then 1
    expect(mockTransferContentToLibrary).toHaveBeenNthCalledWith(1, 2, 2);
    expect(mockTransferContentToLibrary).toHaveBeenNthCalledWith(2, 1, 2);
  });

  it("guards against concurrent moves of the same content", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    // First move is in-flight (never resolves)
    let resolveFirst: (value: Content) => void;
    mockTransferContentToLibrary.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    const firstMove = transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Second move of same content should be blocked
    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(3));

    expect(result).toEqual({ ok: false, reason: "in-flight", message: "Transfer operation is already in progress" });

    // Clean up the first move
    resolveFirst!(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    await firstMove;
  });

  it("clears inFlight guard after move completes", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockTransferContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(1), library_id: asLibraryId(2) })]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Should be able to move again
    useContentDataStore.getState().setContents([createContent({ id: asContentId(1), library_id: asLibraryId(2) })]);
    mockTransferContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(3) }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(1), library_id: asLibraryId(3) })]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(3));

    expect(mockTransferContentToLibrary).toHaveBeenCalledTimes(2);
  });

  it("clears inFlight guard even when move fails", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);

    mockTransferContentToLibrary.mockRejectedValue(new Error("fail"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Should be able to move again after failure
    mockTransferContentToLibrary.mockResolvedValue(createContent({ id: asContentId(1), library_id: asLibraryId(2) }));
    mockGetContentsBulk.mockResolvedValue([createContent({ id: asContentId(1), library_id: asLibraryId(2) })]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(mockTransferContentToLibrary).toHaveBeenCalledTimes(2);
  });

  it("recovers selectedContentId on rollback when content still exists", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockTransferContentToLibrary.mockRejectedValue(new Error("fail"));
    mockGetContentsBulk.mockResolvedValue([content]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBe(1);
  });

  it("clears selectedContentId when recovery confirms the affected libraries are empty", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([content]);
    useContentDataStore.getState().setSelectedContentId(asContentId(1));

    mockTransferContentToLibrary.mockRejectedValue(new Error("fail"));
    // Empty refreshed data authoritatively clears both affected libraries.
    mockGetContentsBulk.mockResolvedValue([]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
    expect(useContentDataStore.getState().contents).toEqual([]);
  });
});
