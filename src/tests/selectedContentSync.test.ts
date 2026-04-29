import { beforeEach, describe, expect, it } from "vitest";
import { useContentStore } from "../store/useContentStore";
import {
  clearSelectedContentIdInStores,
  getSelectedContentIdFromStore,
  setSelectedContentIdInStores,
  toggleSelectedContentIdInStores,
  toggleSingleContentInStores,
} from "../store/selectedContentSync";
import { useSelectionStore } from "../store/useSelectionStore";

describe("selectedContentSync", () => {
  beforeEach(() => {
    useContentStore.setState({ selectedContentId: null });
    useSelectionStore.getState().clearSelection();
  });

  it("sets selected content ID", () => {
    setSelectedContentIdInStores(42);
    expect(getSelectedContentIdFromStore()).toBe(42);
  });

  it("clears selected content ID", () => {
    useContentStore.setState({ selectedContentId: 42 });
    clearSelectedContentIdInStores();
    expect(getSelectedContentIdFromStore()).toBeNull();
  });

  it("toggles selected content ID", () => {
    const firstToggle = toggleSelectedContentIdInStores(7);
    expect(firstToggle).toBe(7);
    expect(getSelectedContentIdFromStore()).toBe(7);

    const secondToggle = toggleSelectedContentIdInStores(7);
    expect(secondToggle).toBeNull();
    expect(getSelectedContentIdFromStore()).toBeNull();
  });

  it("toggles off a single plain-click selection in its scope", () => {
    expect(toggleSingleContentInStores(7, "content-list")).toEqual([7]);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([7]);
    expect(getSelectedContentIdFromStore()).toBe(7);

    expect(toggleSingleContentInStores(7, "content-list")).toEqual([]);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    expect(useSelectionStore.getState().selectionScope).toBeNull();
    expect(getSelectedContentIdFromStore()).toBeNull();
  });

  it("collapses a multi-selection to the plain-clicked item instead of clearing it", () => {
    toggleSingleContentInStores(7, "content-list");
    useSelectionStore.getState().toggleWithCtrl(8, "content-list");

    expect(toggleSingleContentInStores(7, "content-list")).toEqual([7]);
    expect(useSelectionStore.getState().selectedContentIds).toEqual([7]);
    expect(useSelectionStore.getState().selectionScope).toBe("content-list");
    expect(getSelectedContentIdFromStore()).toBe(7);
  });

  it("does not mutate store state for redundant set", () => {
    setSelectedContentIdInStores(5);
    const stateAfterFirstSet = useContentStore.getState();

    setSelectedContentIdInStores(5);
    const stateAfterSecondSet = useContentStore.getState();

    expect(stateAfterSecondSet).toBe(stateAfterFirstSet);
  });
});
