import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useContentDragSelectionStore } from "../store/useContentDragSelectionStore";

describe("useContentDragSelectionStore", () => {
  beforeEach(() => {
    act(() => {
      useContentDragSelectionStore.getState().clearDrag();
    });
  });

  it("starts a drag batch in click order and removes duplicates", () => {
    act(() => {
      useContentDragSelectionStore.getState().beginDrag(3, [5, 7, 5, 9]);
    });

    expect(useContentDragSelectionStore.getState()).toMatchObject({
      sourceLibraryId: 3,
      draggedContentIds: [5, 7, 9],
      isCrossLibraryDrag: false,
    });
  });

  it("preserves cross-library intent when the pointer temporarily loses a target", () => {
    act(() => {
      const store = useContentDragSelectionStore.getState();
      store.beginDrag(1, [1, 2, 3]);
      store.updateTargetLibraryId(2);
      store.updateTargetLibraryId(null);
    });

    expect(useContentDragSelectionStore.getState().isCrossLibraryDrag).toBe(true);
  });

  it("turns cross-library drag off again when the pointer returns to the source library", () => {
    act(() => {
      const store = useContentDragSelectionStore.getState();
      store.beginDrag(1, [1, 2, 3]);
      store.updateTargetLibraryId(2);
      store.updateTargetLibraryId(1);
    });

    expect(useContentDragSelectionStore.getState().isCrossLibraryDrag).toBe(false);
  });

  it("clears the active drag batch", () => {
    act(() => {
      const store = useContentDragSelectionStore.getState();
      store.beginDrag(1, [1, 2]);
      store.updateTargetLibraryId(2);
      store.clearDrag();
    });

    expect(useContentDragSelectionStore.getState()).toMatchObject({
      sourceLibraryId: null,
      draggedContentIds: [],
      isCrossLibraryDrag: false,
    });
  });
});
