import { beforeEach, describe, expect, it } from "vitest";
import { useContentStore } from "../store/useContentStore";
import {
  clearSelectedContentIdInStores,
  getSelectedContentIdFromStore,
  setSelectedContentIdInStores,
  toggleSelectedContentIdInStores,
} from "../store/selectedContentSync";

describe("selectedContentSync", () => {
  beforeEach(() => {
    useContentStore.setState({ selectedContentId: null });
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

  it("does not mutate store state for redundant set", () => {
    setSelectedContentIdInStores(5);
    const stateAfterFirstSet = useContentStore.getState();

    setSelectedContentIdInStores(5);
    const stateAfterSecondSet = useContentStore.getState();

    expect(stateAfterSecondSet).toBe(stateAfterFirstSet);
  });
});
