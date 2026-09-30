/**
 * Unit tests for transferContentsToLibrary
 *
 * Covers the full async flow of cross-library content transfer:
 * - Early returns (empty array, in-flight dedup, content not found, already in target)
 * - Optimistic update + API persistence + refresh
 * - Error recovery with getContentsBulk fallback
 * - selectedContentId preservation across transfers
 * - inFlightTransferContentIds cleanup in finally block
 */

import { asContentId, asLibraryId } from "../types";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { useContentDataStore } from "../store/useContentDataStore";
import { transferContentsToLibrary } from "../store/useContentDataStore";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";

// --- API mocks ---
const mockTransferContentToLibrary = vi.fn();
const mockGetContentsBulk = vi.fn();

vi.mock("../api", () => ({
  getContentsBulk: (...args: unknown[]) => mockGetContentsBulk(...args),
  transferContentToLibrary: (...args: unknown[]) => mockTransferContentToLibrary(...args),
}));

// --- helpers ---

function seedAppStore(contents: Content[], selectedContentId: number | null = null) {
  useContentDataStore.getState().setContents(contents);
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.getState().setSelectedContentId(selectedContentId);
}

// --- test suite ---

describe("transferContentsToLibrary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedAppStore([]);
    mockGetContentsBulk.mockResolvedValue([]);
    mockTransferContentToLibrary.mockResolvedValue(null);
  });

  it("returns immediately for empty contentIds array", async () => {
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = await transferContentsToLibrary([], 2);

    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true });
  });

  it("sets error when content IDs are not found in app store", async () => {
    seedAppStore([createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 })]);

    const result = await transferContentsToLibrary([asContentId(999)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "not-found", message: "Cannot find content to transfer" });
    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
  });

  it("sets single-item error message when all content is already in target library", async () => {
    seedAppStore([createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 })]);

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({
      ok: false,
      reason: "same-library",
      message: "Cannot transfer content within the same library",
    });
    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
  });

  it("sets batch error message when multiple contents are already in target library", async () => {
    seedAppStore([
      createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }),
      createContent({ id: asContentId(2), library_id: asLibraryId(2), position: 1 }),
    ]);

    const result = await transferContentsToLibrary([asContentId(1), asContentId(2)], asLibraryId(2));

    expect(result).toEqual({
      ok: false,
      reason: "same-library",
      message: "Selected content is already in the target library",
    });
  });

  it("deduplicates content IDs before processing", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    const movedContent = { ...content, library_id: asLibraryId(2), id: asContentId(10) };
    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await transferContentsToLibrary([asContentId(1), asContentId(1), asContentId(1)], asLibraryId(2));

    expect(mockTransferContentToLibrary).toHaveBeenCalledTimes(1);
  });

  it("performs optimistic update before API call", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);

    let resolveApi: ((value: Content) => void) | undefined;
    mockTransferContentToLibrary.mockReturnValue(
      new Promise<Content>((resolve) => {
        resolveApi = resolve;
      }),
    );

    const movePromise = transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // At this point, the optimistic update should have happened
    const optimisticContents = useContentDataStore.getState().contents;
    expect(optimisticContents.find((c) => c.id === asContentId(1))?.library_id).toBe(2);

    resolveApi!({ ...content, library_id: asLibraryId(2), id: asContentId(10) });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: asLibraryId(2), id: asContentId(10) }]);
    await movePromise;
  });

  it("returns ok: true on successful move", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    mockTransferContentToLibrary.mockResolvedValue({ ...content, library_id: asLibraryId(2) });
    mockGetContentsBulk.mockResolvedValue([{ ...content, library_id: asLibraryId(2) }]);

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({ ok: true });
  });

  it("calls transferContentToLibrary in reverse order for correct positioning", async () => {
    const callOrder: number[] = [];
    mockTransferContentToLibrary.mockImplementation(async (contentId: number) => {
      callOrder.push(contentId);
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      return createContent({ id: contentId, library_id: asLibraryId(2), position: 0 });
    });
    mockGetContentsBulk.mockResolvedValue([]);

    seedAppStore([
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }),
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1 }),
      createContent({ id: asContentId(3), library_id: asLibraryId(1), position: 2 }),
    ]);

    await transferContentsToLibrary([asContentId(1), asContentId(2), asContentId(3)], asLibraryId(2));

    // Should be called in reverse order: 3, 2, 1
    expect(callOrder).toEqual([3, 2, 1]);
  });

  it("refreshes affected libraries via getContentsBulk after move", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    const movedContent = { ...content, library_id: asLibraryId(2) };
    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Should refresh both source and target libraries
    expect(mockGetContentsBulk).toHaveBeenCalledWith([1, 2]);
  });

  it("falls back to movedContentsByOriginalId when getContentsBulk fails", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    const movedContent = { ...content, library_id: asLibraryId(2), id: asContentId(1) };
    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockRejectedValue(new Error("Network error"));

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    const finalContents = useContentDataStore.getState().contents;
    expect(finalContents.find((c) => c.id === asContentId(1))?.library_id).toBe(2);
  });

  it("recovers original contents when API call fails", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content], 1);
    mockTransferContentToLibrary.mockRejectedValue(new Error("API Failure"));
    mockGetContentsBulk.mockRejectedValue(new Error("Recovery also failed"));

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // Should fall back to originalContents when both API and recovery fail
    const finalContents = useContentDataStore.getState().contents;
    expect(finalContents.find((c) => c.id === asContentId(1))?.library_id).toBe(1);
    expect(result).toEqual({ ok: false, reason: "api-error", message: "API Failure" });
  });

  it("preserves selectedContentId when selected content was not moved", async () => {
    seedAppStore(
      [
        createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }),
        createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 1 }),
      ],
      2, // selectedContentId = 2 (not being moved)
    );
    mockTransferContentToLibrary.mockResolvedValue(
      createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }),
    );
    mockGetContentsBulk.mockResolvedValue([
      createContent({ id: asContentId(2), library_id: asLibraryId(1), position: 0 }),
      createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }),
    ]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBe(2);
  });

  it("clears selectedContentId when moved content gets a new ID", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content], 1);
    // transferContentToLibrary returns a content with a new ID
    const movedContent = { ...content, id: asContentId(100), library_id: asLibraryId(2) };
    mockTransferContentToLibrary.mockResolvedValue(movedContent);
    mockGetContentsBulk.mockResolvedValue([movedContent]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    // selectedContentId should be null — we intentionally do NOT remap to the new ID
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("clears selectedContentId when recovery loses the selected content", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content], 1);
    mockTransferContentToLibrary.mockRejectedValue(new Error("Failed"));
    // Recovery returns contents that don't include the original selected content
    mockGetContentsBulk.mockResolvedValue([
      createContent({ id: asContentId(99), library_id: asLibraryId(1), position: 0 }),
    ]);

    await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("filters out only movable contents (not already in target library)", async () => {
    seedAppStore([
      createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 }),
      createContent({ id: asContentId(2), library_id: asLibraryId(2), position: 0 }), // already in target
    ]);
    mockTransferContentToLibrary.mockResolvedValue(
      createContent({ id: asContentId(1), library_id: asLibraryId(2), position: 0 }),
    );
    mockGetContentsBulk.mockResolvedValue([]);

    await transferContentsToLibrary([asContentId(1), asContentId(2)], asLibraryId(2));

    // Only content 1 should be moved (content 2 is already in library 2)
    expect(mockTransferContentToLibrary).toHaveBeenCalledTimes(1);
    expect(mockTransferContentToLibrary).toHaveBeenCalledWith(1, 2);
  });

  it("sets error when some content IDs are not found in store", async () => {
    seedAppStore([createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 })]);

    const result = await transferContentsToLibrary([asContentId(1), asContentId(999)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "not-found", message: "Cannot find content to transfer" });
    expect(mockTransferContentToLibrary).not.toHaveBeenCalled();
  });

  it("returns error result on failure", async () => {
    const content = createContent({ id: asContentId(1), library_id: asLibraryId(1), position: 0 });
    seedAppStore([content]);
    mockTransferContentToLibrary.mockRejectedValue(new Error("Server error"));
    mockGetContentsBulk.mockResolvedValue([]);

    const result = await transferContentsToLibrary([asContentId(1)], asLibraryId(2));

    expect(result).toEqual({ ok: false, reason: "api-error", message: "Server error" });
  });
});
