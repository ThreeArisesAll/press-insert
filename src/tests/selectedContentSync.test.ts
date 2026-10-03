import { asContentId, asLibraryId } from "../types";
import type { TransferContentsResult } from "../api/contents";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  getSelectedContentId as getSelectedContentIdFromStore,
  clearContentSelection as clearContentSelectionInStores,
  selectSingleContent as selectSingleContentInStores,
  toggleSingleContent as toggleSingleContentInStores,
  toggleCtrlSelectedContent as toggleCtrlSelectedContentInStores,
  pruneSelectedContentIds as pruneSelectedContentIdsInStores,
  selectRangeContent as selectRangeContentInStores,
  extendRangeContent as extendRangeContentInStores,
  selectAllContent as selectAllContentInStores,
  captureTransferSelection,
  reconcileTransferredSelection,
  removeDeletedContentSelection,
  transferContentsToLibrary,
} from "../store/stateActions";
import { useContentDataStore } from "../store/useContentDataStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { createContent, createLibrary } from "./helpers/contentFactory";

const { mockTransfer } = vi.hoisted(() => ({ mockTransfer: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  transferContentsToLibrary: mockTransfer,
}));

vi.mock("../store/useContentDataStore", async () => {
  const { create } = await import("zustand");
  const actual = await vi.importActual<typeof import("../store/useContentDataStore")>("../store/useContentDataStore");
  return actual;
});

vi.mock("../store/useSelectionStore", async () => {
  const { create } = await import("zustand");
  const actual = await vi.importActual<typeof import("../store/useSelectionStore")>("../store/useSelectionStore");
  return actual;
});

describe("selectedContentSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useContentDataStore.setState({ selectedContentId: null, focusContentId: null });
    useSelectionStore.getState().clearSelection();
  });

  describe("getSelectedContentIdFromStore", () => {
    it("returns selected content ID from store", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
      expect(getSelectedContentIdFromStore()).toBe(42);
    });

    it("returns null when no selection", () => {
      useContentDataStore.setState({ selectedContentId: null });
      expect(getSelectedContentIdFromStore()).toBeNull();
    });
  });

  describe("transfer selection reconciliation", () => {
    const firstId = asContentId(1);
    const secondId = asContentId(2);
    const thirdId = asContentId(3);
    const allIds = [firstId, secondId, thirdId];

    it("keeps edits and a new selection made in the microtask after native contents are published", async () => {
      const sourceId = asLibraryId(1);
      const targetId = asLibraryId(2);
      const original = createContent({ id: firstId, library_id: sourceId, text_value: "before transfer" });
      useContentDataStore.setState({ contents: [original] });
      useLibraryStore.getState().setLibraries([createLibrary({ id: sourceId }), createLibrary({ id: targetId })]);
      selectSingleContentInStores(firstId, "content-list");
      let resolve!: (result: TransferContentsResult) => void;
      mockTransfer.mockReturnValueOnce(
        new Promise<TransferContentsResult>((done) => {
          resolve = done;
        }),
      );

      const pending = transferContentsToLibrary([firstId], targetId);
      resolve({
        moved_content_ids: [firstId],
        content_id_watermark: 1,
        affected_libraries: [
          { library_id: sourceId, contents: [] },
          { library_id: targetId, contents: [{ ...original, library_id: targetId }] },
        ],
      });
      await Promise.resolve();
      expect(useContentDataStore.getState().contents[0].library_id).toBe(targetId);

      useContentDataStore.getState().updateContent(firstId, { text_value: "edited after native completion" });
      const added = createContent({ id: secondId, library_id: targetId, text_value: "added after native completion" });
      useContentDataStore.getState().createContent(added);
      selectSingleContentInStores(secondId, "search-results");
      useContentDataStore.getState().setFocusContentId(secondId);

      expect(await pending).toEqual({ ok: true });
      expect(useContentDataStore.getState().contents).toEqual([
        expect.objectContaining({ id: firstId, text_value: "edited after native completion", library_id: targetId }),
        added,
      ]);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");
      expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
      expect(useContentDataStore.getState().focusContentId).toBe(secondId);
    });

    it("leaves contents and a new selection untouched when an empty transfer is awaited", async () => {
      const original = createContent({ id: firstId });
      useContentDataStore.setState({ contents: [original] });
      const pending = transferContentsToLibrary([], asLibraryId(2));
      const added = createContent({ id: secondId });
      useContentDataStore.getState().createContent(added);
      selectSingleContentInStores(secondId, "search-results");

      expect(await pending).toEqual({ ok: true });
      expect(useContentDataStore.getState().contents).toEqual([original, added]);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
      expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
      expect(mockTransfer).not.toHaveBeenCalled();
    });

    it("removes only moved IDs from the unchanged starting selection and keeps its scope", () => {
      useSelectionStore.getState().setSelectedContentIds(allIds, "search-results");
      useContentDataStore.setState({ selectedContentId: firstId, focusContentId: thirdId });
      const start = captureTransferSelection();

      reconcileTransferredSelection(start, [firstId, thirdId], allIds);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
      expect(useContentDataStore.getState().focusContentId).toBeNull();
    });

    it("preserves active and focus IDs that did not move", () => {
      useSelectionStore.getState().setSelectedContentIds([firstId, secondId], "content-list");
      useContentDataStore.setState({ selectedContentId: secondId, focusContentId: secondId });
      const start = captureTransferSelection();

      reconcileTransferredSelection(start, [firstId], allIds);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
      expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
      expect(useContentDataStore.getState().focusContentId).toBe(secondId);
    });

    it("clears the scope when all IDs in the unchanged starting selection have moved", () => {
      selectSingleContentInStores(firstId, "content-list");
      const start = captureTransferSelection();

      reconcileTransferredSelection(start, [firstId], allIds);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
      expect(useSelectionStore.getState().selectionScope).toBeNull();
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
    });

    it("does not manufacture selection changes when no ID needs to be removed", () => {
      selectSingleContentInStores(firstId, "content-list");
      const start = captureTransferSelection();

      reconcileTransferredSelection(start, [secondId], allIds);

      expect(useSelectionStore.getState()).toBe(start.selection);
      expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
    });

    it("preserves a new selection made during the transfer", () => {
      selectSingleContentInStores(firstId, "content-list");
      const start = captureTransferSelection();
      selectSingleContentInStores(secondId, "search-results");
      useContentDataStore.setState({ focusContentId: secondId });
      const newSelection = useSelectionStore.getState();

      reconcileTransferredSelection(start, [secondId], allIds);

      expect(useSelectionStore.getState()).toBe(newSelection);
      expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
      expect(useContentDataStore.getState().focusContentId).toBe(secondId);
    });

    it("preserves a deliberate reselection of the same moved ID", () => {
      selectSingleContentInStores(firstId, "content-list");
      const start = captureTransferSelection();
      selectSingleContentInStores(firstId, "content-list");

      reconcileTransferredSelection(start, [firstId], allIds);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId]);
      expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
    });

    it("preserves the selection when only the active ID changed during the transfer", () => {
      useSelectionStore.getState().setSelectedContentIds([firstId, secondId], "content-list");
      useContentDataStore.setState({ selectedContentId: firstId });
      const start = captureTransferSelection();
      useContentDataStore.setState({ selectedContentId: secondId });

      reconcileTransferredSelection(start, [firstId, secondId], allIds);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId, secondId]);
      expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
    });

    it("preserves the selection when only keyboard focus changed during the transfer", () => {
      selectSingleContentInStores(firstId, "content-list");
      const start = captureTransferSelection();
      useContentDataStore.setState({ focusContentId: secondId });

      reconcileTransferredSelection(start, [firstId, secondId], allIds);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([firstId]);
      expect(useContentDataStore.getState().selectedContentId).toBe(firstId);
      expect(useContentDataStore.getState().focusContentId).toBe(secondId);
    });

    it("prunes genuinely absent IDs from a new selection without clearing remaining selection or scope", () => {
      selectSingleContentInStores(firstId, "content-list");
      const start = captureTransferSelection();
      useSelectionStore.getState().setSelectedContentIds([secondId, thirdId], "search-results");
      useContentDataStore.setState({ selectedContentId: thirdId, focusContentId: thirdId });

      reconcileTransferredSelection(start, [secondId], [firstId, secondId]);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
      expect(useContentDataStore.getState().focusContentId).toBeNull();
    });

    it("removes confirmed deleted IDs from the latest selection without touching other IDs", () => {
      useSelectionStore.getState().setSelectedContentIds(allIds, "search-results");
      useContentDataStore.setState({ selectedContentId: secondId, focusContentId: thirdId });

      removeDeletedContentSelection([firstId, thirdId]);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([secondId]);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");
      expect(useContentDataStore.getState().selectedContentId).toBe(secondId);
      expect(useContentDataStore.getState().focusContentId).toBeNull();
    });

    it("clears the scope when all currently selected IDs are confirmed deleted", () => {
      selectSingleContentInStores(firstId, "search-results");
      useContentDataStore.setState({ focusContentId: firstId });

      removeDeletedContentSelection([firstId]);

      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
      expect(useSelectionStore.getState().selectionScope).toBeNull();
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
      expect(useContentDataStore.getState().focusContentId).toBeNull();
    });
  });

  describe("clearContentSelectionInStores", () => {
    it("clears all selections", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
      useSelectionStore.getState().selectSingle(asContentId(42), "content-list");
      clearContentSelectionInStores();
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    });
  });

  describe("selectSingleContentInStores", () => {
    it("selects single content with scope", () => {
      const result = selectSingleContentInStores(asContentId(123), "content-list");
      expect(result).toEqual([123]);
      expect(useContentDataStore.getState().selectedContentId).toBe(123);
    });
  });

  describe("toggleSingleContentInStores", () => {
    it("selects a different content item", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(123) });
      useSelectionStore.getState().selectSingle(asContentId(123), "content-list");

      const result = toggleSingleContentInStores(asContentId(456), "content-list");

      expect(result).toEqual([456]);
      expect(useContentDataStore.getState().selectedContentId).toBe(456);
    });

    it("clears selection when toggling same ID", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(123) });
      useSelectionStore.getState().selectSingle(asContentId(123), "content-list");

      const result = toggleSingleContentInStores(asContentId(123), "content-list");

      expect(result).toEqual([]);
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
    });
  });

  describe("toggleCtrlSelectedContentInStores", () => {
    it("adds content to selection with ctrl", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(123) });
      useSelectionStore.getState().selectSingle(asContentId(123), "content-list");

      const result = toggleCtrlSelectedContentInStores(asContentId(456), "content-list");

      expect(result).toContain(456);
      expect(useContentDataStore.getState().selectedContentId).toBe(456);
    });

    it("removes content from selection with ctrl", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(123) });
      useSelectionStore.getState().selectSingle(asContentId(123), "content-list");
      toggleCtrlSelectedContentInStores(asContentId(456), "content-list");

      const result = toggleCtrlSelectedContentInStores(asContentId(456), "content-list");

      expect(result).not.toContain(456);
    });
  });

  describe("pruneSelectedContentIdsInStores", () => {
    it("prunes selection against valid IDs", () => {
      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(3), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = pruneSelectedContentIdsInStores([1, 3], "content-list");

      expect(result).toEqual([1, 3]);
    });

    it("clears selectedContentId to null when active id is pruned out (no fallback)", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(2) });
      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(3), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      pruneSelectedContentIdsInStores([1, 3], "content-list");

      // active id 2 is gone from the view → null, NOT fallback to last remaining (3)
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
    });

    it("keeps selectedContentId when it is still in the view", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(1) });
      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(2), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      pruneSelectedContentIdsInStores([1, 2], "content-list");

      expect(useContentDataStore.getState().selectedContentId).toBe(1);
    });
  });

  describe("selectRangeContentInStores", () => {
    const orderedIds = [10, 20, 30, 40, 50];

    it("selects range from anchor to target", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(20) });
      useSelectionStore.getState().selectSingle(asContentId(20), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectRangeContentInStores(asContentId(40), orderedIds, "content-list");

      expect(result).toEqual([20, 30, 40]);
      expect(useContentDataStore.getState().selectedContentId).toBe(20);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([20, 30, 40]);
    });

    it("falls back to selectSingle when no anchor exists", () => {
      useContentDataStore.setState({ selectedContentId: null });

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectRangeContentInStores(asContentId(30), orderedIds, "content-list");

      expect(result).toEqual([30]);
      expect(useContentDataStore.getState().selectedContentId).toBe(30);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([30]);
    });

    it("preserves anchor as the active content ID", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(10) });
      useSelectionStore.getState().selectSingle(asContentId(10), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      selectRangeContentInStores(asContentId(50), orderedIds, "content-list");

      expect(useContentDataStore.getState().selectedContentId).toBe(10);
    });

    it("replaces previous ordered selection with the range", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(20) });
      useSelectionStore.getState().selectSingle(asContentId(20), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(30), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectRangeContentInStores(asContentId(40), orderedIds, "content-list");

      expect(result).toEqual([20, 30, 40]);
    });
  });

  describe("extendRangeContentInStores", () => {
    const orderedIds = [10, 20, 30, 40, 50];

    it("extends existing selection by adding range", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(10) });
      useSelectionStore.getState().selectSingle(asContentId(10), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = extendRangeContentInStores(40, orderedIds, "content-list");

      // 10 selected, range 10..40 = [10,20,30,40], merged with [10] = [10,20,30,40]
      expect(result).toEqual([10, 20, 30, 40]);
      expect(useContentDataStore.getState().selectedContentId).toBe(10);
    });

    it("falls back to selectSingle when no anchor exists", () => {
      useContentDataStore.setState({ selectedContentId: null });

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = extendRangeContentInStores(30, orderedIds, "content-list");

      expect(result).toEqual([30]);
      expect(useContentDataStore.getState().selectedContentId).toBe(30);
    });

    it("merges range into existing multi-selection without duplicates", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(10) });
      useSelectionStore.getState().selectSingle(asContentId(10), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(50), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = extendRangeContentInStores(40, orderedIds, "content-list");

      // Existing [10, 50], range 10..40 = [10,20,30,40], merged = [10, 50, 20, 30, 40]
      expect(result).toEqual([10, 50, 20, 30, 40]);
    });
  });

  describe("selectAllContentInStores", () => {
    it("selects all content IDs and sets first as active", () => {
      const allIds = [1, 2, 3, 4, 5];

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores(allIds, "content-list");

      expect(result).toEqual([1, 2, 3, 4, 5]);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2, 3, 4, 5]);
      expect(useSelectionStore.getState().selectionScope).toBe("content-list");
      expect(useContentDataStore.getState().selectedContentId).toBe(1);
    });

    it("replaces existing selection", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(99) });
      useSelectionStore.getState().selectSingle(asContentId(99), "content-list");
      useSelectionStore.getState().toggleWithCtrl(asContentId(88), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores([10, 20, 30], "content-list");

      expect(result).toEqual([10, 20, 30]);
      expect(useContentDataStore.getState().selectedContentId).toBe(10);
    });

    it("clears selection when given empty array", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(99) });
      useSelectionStore.getState().selectSingle(asContentId(99), "content-list");

      const result = selectAllContentInStores([], "content-list");

      expect(result).toEqual([]);
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    });

    it("works with search-results scope", () => {
      const searchResultIds = [101, 102, 103];

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores(searchResultIds, "search-results");

      expect(result).toEqual([101, 102, 103]);
      expect(useSelectionStore.getState().selectionScope).toBe("search-results");
      expect(useContentDataStore.getState().selectedContentId).toBe(101);
    });

    it("clears selection when all items already selected (toggle off)", () => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      useSelectionStore.getState().setSelectedContentIds([1, 2, 3], "content-list");
      useContentDataStore.setState({ selectedContentId: asContentId(1) });

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores([1, 2, 3], "content-list");

      expect(result).toEqual([]);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
      expect(useSelectionStore.getState().selectionScope).toBeNull();
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
    });

    it("selects all when not all items are selected (toggle on)", () => {
      useSelectionStore.getState().selectSingle(asContentId(1), "content-list");

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores([1, 2, 3], "content-list");

      expect(result).toEqual([1, 2, 3]);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([1, 2, 3]);
    });

    it("does not toggle off when scope is different", () => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      useSelectionStore.getState().setSelectedContentIds([1, 2, 3], "search-results");
      useContentDataStore.setState({ selectedContentId: asContentId(1) });

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores([1, 2, 3], "content-list");

      expect(result).toEqual([1, 2, 3]);
      expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    });

    it("toggles off when all items selected in same scope", () => {
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      useSelectionStore.getState().setSelectedContentIds([1, 2, 3], "content-list");
      useContentDataStore.setState({ selectedContentId: asContentId(1) });

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = selectAllContentInStores([1, 2, 3], "content-list");

      expect(result).toEqual([]);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    });
  });
});
