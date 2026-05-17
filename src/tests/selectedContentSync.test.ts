import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  getSelectedContentIdFromStore,
  setSelectedContentIdInStores,
  clearSelectedContentIdInStores,
  clearContentSelectionInStores,
  selectSingleContentInStores,
  toggleSingleContentInStores,
  toggleCtrlSelectedContentInStores,
  pruneSelectedContentIdsInStores,
  toggleSelectedContentIdInStores,
} from "../store/selectedContentSync";
import { useAppStore } from "../store/useAppStore";
import { useSelectionStore } from "../store/useSelectionStore";

vi.mock("../store/useAppStore", async () => {
  const { create } = await import("zustand");
  const actual =
    await vi.importActual<typeof import("../store/useAppStore")>("../store/useAppStore");
  return actual;
});

vi.mock("../store/useSelectionStore", async () => {
  const { create } = await import("zustand");
  const actual = await vi.importActual<typeof import("../store/useSelectionStore")>(
    "../store/useSelectionStore",
  );
  return actual;
});

describe("selectedContentSync", () => {
  beforeEach(() => {
    useAppStore.setState({ selectedContentId: null });
    useSelectionStore.getState().clearSelection();
  });

  describe("getSelectedContentIdFromStore", () => {
    it("returns selected content ID from store", () => {
      useAppStore.setState({ selectedContentId: 42 });
      expect(getSelectedContentIdFromStore()).toBe(42);
    });

    it("returns null when no selection", () => {
      useAppStore.setState({ selectedContentId: null });
      expect(getSelectedContentIdFromStore()).toBeNull();
    });
  });

  describe("setSelectedContentIdInStores", () => {
    it("clears ordered selection by default", () => {
      useSelectionStore.getState().selectSingle(99, "content-list");
      setSelectedContentIdInStores(42);
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
      expect(useAppStore.getState().selectedContentId).toBe(42);
    });

    it("preserves ordered selection when requested", () => {
      useSelectionStore.getState().selectSingle(99, "content-list");
      setSelectedContentIdInStores(42, { preserveOrderedSelection: true });
      expect(useSelectionStore.getState().selectedContentIds).toEqual([99]);
      expect(useAppStore.getState().selectedContentId).toBe(42);
    });

    it("avoids redundant store writes", () => {
      useAppStore.setState({ selectedContentId: 42 });
      const spy = vi.spyOn(useAppStore.getState(), "setSelectedContentId");
      setSelectedContentIdInStores(42);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe("clearSelectedContentIdInStores", () => {
    it("clears the selected content ID", () => {
      useAppStore.setState({ selectedContentId: 42 });
      clearSelectedContentIdInStores();
      expect(useAppStore.getState().selectedContentId).toBeNull();
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    });
  });

  describe("clearContentSelectionInStores", () => {
    it("clears all selections", () => {
      useAppStore.setState({ selectedContentId: 42 });
      useSelectionStore.getState().selectSingle(42, "content-list");
      clearContentSelectionInStores();
      expect(useAppStore.getState().selectedContentId).toBeNull();
      expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    });
  });

  describe("selectSingleContentInStores", () => {
    it("selects single content with scope", () => {
      const result = selectSingleContentInStores(123, "content-list");
      expect(result).toEqual([123]);
      expect(useAppStore.getState().selectedContentId).toBe(123);
    });
  });

  describe("toggleSingleContentInStores", () => {
    it("selects a different content item", () => {
      useAppStore.setState({ selectedContentId: 123 });
      useSelectionStore.getState().selectSingle(123, "content-list");

      const result = toggleSingleContentInStores(456, "content-list");

      expect(result).toEqual([456]);
      expect(useAppStore.getState().selectedContentId).toBe(456);
    });

    it("clears selection when toggling same ID", () => {
      useAppStore.setState({ selectedContentId: 123 });
      useSelectionStore.getState().selectSingle(123, "content-list");

      const result = toggleSingleContentInStores(123, "content-list");

      expect(result).toEqual([]);
      expect(useAppStore.getState().selectedContentId).toBeNull();
    });
  });

  describe("toggleCtrlSelectedContentInStores", () => {
    it("adds content to selection with ctrl", () => {
      useAppStore.setState({ selectedContentId: 123 });
      useSelectionStore.getState().selectSingle(123, "content-list");

      const result = toggleCtrlSelectedContentInStores(456, "content-list");

      expect(result).toContain(456);
      expect(useAppStore.getState().selectedContentId).toBe(456);
    });

    it("removes content from selection with ctrl", () => {
      useAppStore.setState({ selectedContentId: 123 });
      useSelectionStore.getState().selectSingle(123, "content-list");
      toggleCtrlSelectedContentInStores(456, "content-list");

      const result = toggleCtrlSelectedContentInStores(456, "content-list");

      expect(result).not.toContain(456);
    });
  });

  describe("pruneSelectedContentIdsInStores", () => {
    it("prunes selection against valid IDs", () => {
      useSelectionStore.getState().selectSingle(1, "content-list");
      useSelectionStore.getState().toggleWithCtrl(2, "content-list");
      useSelectionStore.getState().toggleWithCtrl(3, "content-list");

      const result = pruneSelectedContentIdsInStores([1, 3], "content-list");

      expect(result).toEqual([1, 3]);
    });
  });

  describe("toggleSelectedContentIdInStores", () => {
    it("toggles selected content ID on", () => {
      useAppStore.setState({ selectedContentId: null });

      const result = toggleSelectedContentIdInStores(42);

      expect(result).toBe(42);
      expect(useAppStore.getState().selectedContentId).toBe(42);
    });

    it("clears when toggling same ID", () => {
      useAppStore.setState({ selectedContentId: 42 });

      const result = toggleSelectedContentIdInStores(42);

      expect(result).toBeNull();
      expect(useAppStore.getState().selectedContentId).toBeNull();
    });
  });
});
