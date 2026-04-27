import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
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
      result.current.selectSingle(3, "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([3]);
    expect(result.current.selectionScope).toBe("content-list");
  });

  it("appends Ctrl selections in click order and removes existing items", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(1, "content-list");
      result.current.toggleWithCtrl(2, "content-list");
      result.current.toggleWithCtrl(3, "content-list");
      result.current.toggleWithCtrl(2, "content-list");
      result.current.toggleWithCtrl(2, "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([1, 3, 2]);
    expect(result.current.selectionScope).toBe("content-list");
  });

  it("restarts selection when Ctrl-toggling into another scope", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(1, "content-list");
      result.current.toggleWithCtrl(2, "content-list");
      result.current.toggleWithCtrl(9, "search-results");
    });

    expect(result.current.selectedContentIds).toEqual([9]);
    expect(result.current.selectionScope).toBe("search-results");
  });

  it("clears scope when the last Ctrl-selected item is removed", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(1, "search-results");
      result.current.toggleWithCtrl(1, "search-results");
    });

    expect(result.current.selectedContentIds).toEqual([]);
    expect(result.current.selectionScope).toBeNull();
  });

  it("prunes invalid IDs while preserving order", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(1, "content-list");
      result.current.toggleWithCtrl(2, "content-list");
      result.current.toggleWithCtrl(3, "content-list");
      result.current.pruneSelection([3, 1], "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([1, 3]);
    expect(result.current.selectionScope).toBe("content-list");
  });

  it("ignores prune requests for another scope", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(1, "search-results");
      result.current.toggleWithCtrl(2, "search-results");
      result.current.pruneSelection([1], "content-list");
    });

    expect(result.current.selectedContentIds).toEqual([1, 2]);
    expect(result.current.selectionScope).toBe("search-results");
  });

  it("checks selection membership with optional scope matching", () => {
    const { result } = renderHook(() => useSelectionStore());

    act(() => {
      result.current.toggleWithCtrl(5, "content-list");
    });

    expect(result.current.isSelected(5)).toBe(true);
    expect(result.current.isSelected(5, "content-list")).toBe(true);
    expect(result.current.isSelected(5, "search-results")).toBe(false);
    expect(result.current.isSelected(9)).toBe(false);
  });
});
