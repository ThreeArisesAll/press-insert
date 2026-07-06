import { asContentId } from "../types";
import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook } from "./testUtils";
import { useSelectionStore } from "../store/useSelectionStore";

describe("useSelectionStore", () => {
  beforeEach(() => {
    useSelectionStore.getState().clearSelection();
  });

  it("starts with empty ordered selection", () => {
    const { result } = renderHook(() => useSelectionStore());
    expect(result.current.selectedContentIds).toEqual([]);
    expect(result.current.selectionScope).toBeNull();
  });

  it("selects a single item for a scope", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.selectSingle(asContentId(3), "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([3]);
    expect(result.current.selectionScope).toBe("content-list");
  });

  it("appends Ctrl selections in click order and removes existing items", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(asContentId(1), "content-list");
      result.current.toggleWithCtrl(asContentId(2), "content-list");
      result.current.toggleWithCtrl(asContentId(3), "content-list");
      result.current.toggleWithCtrl(asContentId(2), "content-list");
      result.current.toggleWithCtrl(asContentId(2), "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([1, 3, 2]);
    expect(result.current.selectionScope).toBe("content-list");
  });

  it("restarts selection when Ctrl-toggling into another scope", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(asContentId(1), "content-list");
      result.current.toggleWithCtrl(asContentId(2), "content-list");
      result.current.toggleWithCtrl(asContentId(9), "search-results");
    });

    expect(result.current.selectedContentIds).toEqual([9]);
    expect(result.current.selectionScope).toBe("search-results");
  });

  it("clears scope when the last Ctrl-selected item is removed", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(asContentId(1), "search-results");
      result.current.toggleWithCtrl(asContentId(1), "search-results");
    });

    expect(result.current.selectedContentIds).toEqual([]);
    expect(result.current.selectionScope).toBeNull();
  });

  it("prunes invalid IDs while preserving order", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(asContentId(1), "content-list");
      result.current.toggleWithCtrl(asContentId(2), "content-list");
      result.current.toggleWithCtrl(asContentId(3), "content-list");
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      result.current.pruneSelection([3, 1], "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([1, 3]);
    expect(result.current.selectionScope).toBe("content-list");
  });

  it("ignores prune requests for another scope", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(asContentId(1), "search-results");
      result.current.toggleWithCtrl(asContentId(2), "search-results");
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      result.current.pruneSelection([1], "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([1, 2]);
    expect(result.current.selectionScope).toBe("search-results");
  });

  describe("selectRange", () => {
    it("selects range from anchor to target in list order", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30, 40, 50];

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.selectRange(asContentId(20), asContentId(40), orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([20, 30, 40]);
      expect(result.current.selectionScope).toBe("content-list");
    });

    it("selects range regardless of anchor/target order (target before anchor)", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30, 40, 50];

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.selectRange(asContentId(40), asContentId(20), orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([20, 30, 40]);
    });

    it("selects single item when anchor equals target", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30];

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.selectRange(asContentId(20), asContentId(20), orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([20]);
    });

    it("returns only target when anchor not in orderedIds", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30];

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.selectRange(asContentId(99), asContentId(20), orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([20]);
    });

    it("returns only target when target not in orderedIds", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30];

      act(() => {
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.selectRange(asContentId(20), asContentId(99), orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([99]);
    });

    it("replaces existing selection with the range", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30, 40, 50];

      act(() => {
        result.current.selectSingle(asContentId(10), "content-list");
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.selectRange(asContentId(20), asContentId(40), orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([20, 30, 40]);
    });
  });

  describe("extendRange", () => {
    it("extends existing selection by merging range into it", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30, 40, 50];

      act(() => {
        result.current.selectSingle(asContentId(10), "content-list");
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.extendRange(30, 50, orderedIds, "content-list");
      });

      // 10 was selected, range 30..50 is [30,40,50], merged = [10, 30, 40, 50]
      expect(result.current.selectedContentIds).toEqual([10, 30, 40, 50]);
      expect(result.current.selectionScope).toBe("content-list");
    });

    it("does not duplicate IDs already in selection", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30, 40, 50];

      act(() => {
        result.current.selectSingle(asContentId(30), "content-list");
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.extendRange(30, 50, orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([30, 40, 50]);
    });

    it("replaces selection when scope changes", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30];

      act(() => {
        result.current.selectSingle(asContentId(10), "content-list");
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.extendRange(20, 30, orderedIds, "search-results");
      });

      expect(result.current.selectedContentIds).toEqual([20, 30]);
      expect(result.current.selectionScope).toBe("search-results");
    });

    it("handles target before anchor in the ordered list", () => {
      const { result } = renderHook(() => useSelectionStore());
      const orderedIds = [10, 20, 30, 40, 50];

      act(() => {
        result.current.selectSingle(asContentId(50), "content-list");
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        result.current.extendRange(50, 20, orderedIds, "content-list");
      });

      expect(result.current.selectedContentIds).toEqual([50, 20, 30, 40]);
    });
  });
});
