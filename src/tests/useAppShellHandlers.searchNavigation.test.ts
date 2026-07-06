/**
 * Tests for handleSelectSearchResult keyboard-navigation selection behavior.
 *
 * Verifies the alignment with the spec for the search-results list:
 * - Keyboard navigation (isNavigation: true) never toggles/deselects the target.
 * - Keyboard navigation collapses a multi-selection to the single target.
 * - Plain calls (clicks, no isNavigation flag) keep toggle semantics.
 */

import { asContentId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { useAppShellHandlers } from "../hooks/useAppShellHandlers";
import { useContentDataStore } from "../store/useContentDataStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useModalStore } from "../store/useModalStore";
import { createContent } from "./helpers/contentFactory";
import type { Content } from "../types";

function seedSearchResults(): Content[] {
  return [
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    createContent({ id: asContentId(1), library_id: asContentId(1), position: 0, text_value: "a" }),
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    createContent({ id: asContentId(2), library_id: asContentId(1), position: 1, text_value: "b" }),
    // @ts-expect-error strictNullChecks — branded type mismatch in test
    createContent({ id: asContentId(3), library_id: asContentId(1), position: 2, text_value: "c" }),
  ];
}

function selectSingle(id: number) {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.setState({ selectedContentId: id });
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useSelectionStore.getState().setSelectedContentIds([id], "search-results");
}

function selectMulti(ids: number[], anchorId: number) {
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useContentDataStore.setState({ selectedContentId: anchorId });
  // @ts-expect-error strictNullChecks — branded type mismatch in test
  useSelectionStore.getState().setSelectedContentIds(ids, "search-results");
}

function snapshot() {
  return {
    active: useContentDataStore.getState().selectedContentId,
    ids: useSelectionStore.getState().selectedContentIds,
  };
}

describe("handleSelectSearchResult — keyboard navigation (isNavigation)", () => {
  let sortedSearchResults: Content[];

  beforeEach(() => {
    sortedSearchResults = seedSearchResults();
    useContentDataStore.setState({ selectedContentId: null });
    useSelectionStore.getState().clearSelection();
    useLibraryStore.setState({ selectedLibraryId: null });
    useModalStore.getState().closeAllModals();
  });

  it("does not deselect when navigating onto the already-only-selected item", () => {
    selectSingle(1);

    const { result } = renderHook(() => useAppShellHandlers({ sortedSearchResults, setSearchQuery: vi.fn() }));

    act(() => {
      // Simulates pressing Home while already on the first result.
      result.current.handleSelectSearchResult(sortedSearchResults[0], {
        ctrlKey: false,
        shiftKey: false,
        isNavigation: true,
      });
    });

    const { active, ids } = snapshot();
    expect(active).toBe(1);
    expect(ids).toEqual([1]);
  });

  it("collapses a multi-selection to the single navigated target", () => {
    selectMulti([1, 2, 3], 1);

    const { result } = renderHook(() => useAppShellHandlers({ sortedSearchResults, setSearchQuery: vi.fn() }));

    act(() => {
      // Simulates pressing ArrowDown: lands on the second result.
      result.current.handleSelectSearchResult(sortedSearchResults[1], {
        ctrlKey: false,
        shiftKey: false,
        isNavigation: true,
      });
    });

    const { active, ids } = snapshot();
    expect(active).toBe(2);
    expect(ids).toEqual([2]);
  });

  it("plain call (no isNavigation) still toggles off the only-selected item", () => {
    selectSingle(1);

    const { result } = renderHook(() => useAppShellHandlers({ sortedSearchResults, setSearchQuery: vi.fn() }));

    act(() => {
      // Simulates a plain click on the already-selected item.
      result.current.handleSelectSearchResult(sortedSearchResults[0]);
    });

    const { active, ids } = snapshot();
    expect(active).toBeNull();
    expect(ids).toEqual([]);
  });
});
