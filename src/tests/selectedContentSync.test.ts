import { asContentId } from "../types";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  getSelectedContentId as getSelectedContentIdFromStore,
  setSelectedContentId as setSelectedContentIdInStores,
  clearContentSelection as clearContentSelectionInStores,
  selectSingleContent as selectSingleContentInStores,
  toggleSingleContent as toggleSingleContentInStores,
  toggleCtrlSelectedContent as toggleCtrlSelectedContentInStores,
  pruneSelectedContentIds as pruneSelectedContentIdsInStores,
  toggleSelectedContentId as toggleSelectedContentIdInStores,
  selectRangeContent as selectRangeContentInStores,
  extendRangeContent as extendRangeContentInStores,
  selectAllContent as selectAllContentInStores,
} from "../store/stateActions";
import { useContentDataStore } from "../store/useContentDataStore";
import { useSelectionStore } from "../store/useSelectionStore";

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
    useContentDataStore.setState({ selectedContentId: null });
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

  describe("setSelectedContentIdInStores", () => {
    it("clears ordered selection by default", () => {
      useSelectionStore.getState().selectSingle(asContentId(99), "content-list");
      setSelectedContentIdInStores(asContentId(42));
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
      expect(useContentDataStore.getState().selectedContentId).toBe(42);
    });

    it("preserves ordered selection when requested", () => {
      useSelectionStore.getState().selectSingle(asContentId(99), "content-list");
      setSelectedContentIdInStores(asContentId(42), { preserveOrderedSelection: true });
      expect(useSelectionStore.getState().selectedContentIds).toEqual([99]);
      expect(useContentDataStore.getState().selectedContentId).toBe(42);
    });

    it("avoids redundant store writes", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
      const spy = vi.spyOn(useContentDataStore.getState(), "setSelectedContentId");
      setSelectedContentIdInStores(asContentId(42));
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe("clearSelectedContentIdInStores", () => {
    // ponytail: tests the setSelectedContentId(null) inline
    it("clears the selected content ID", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
      setSelectedContentIdInStores(null);
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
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
  });

  describe("toggleSelectedContentIdInStores", () => {
    it("toggles selected content ID on", () => {
      useContentDataStore.setState({ selectedContentId: null });

      const result = toggleSelectedContentIdInStores(asContentId(42));

      expect(result).toBe(42);
      expect(useContentDataStore.getState().selectedContentId).toBe(42);
    });

    it("clears when toggling same ID", () => {
      useContentDataStore.setState({ selectedContentId: asContentId(42) });

      const result = toggleSelectedContentIdInStores(asContentId(42));

      expect(result).toBeNull();
      expect(useContentDataStore.getState().selectedContentId).toBeNull();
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
