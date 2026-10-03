import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useContentUiStore } from "../store/useContentStore";

beforeEach(() => {
  vi.clearAllMocks();
  useContentUiStore.setState({
    hoveredContentId: null,
    transferState: { isLoading: false, errorMessage: null },
    lastAddedContentId: null,
    sharedSwapContentIds: [],
    sharedSwapSourceLibraryId: null,
  });
});

// ---------------------------------------------------------------------------
// useContentUiStore — simple state actions
// ---------------------------------------------------------------------------
describe("useContentUiStore", () => {
  it("sets and clears hovered content ID", () => {
    useContentUiStore.getState().setHoveredContentId(asContentId(42));
    expect(useContentUiStore.getState().hoveredContentId).toBe(42);
    useContentUiStore.getState().setHoveredContentId(null);
    expect(useContentUiStore.getState().hoveredContentId).toBeNull();
  });

  it("sets and clears transfer state", () => {
    useContentUiStore.getState().setTransferState({ isLoading: true, errorMessage: null });
    expect(useContentUiStore.getState().transferState).toEqual({ isLoading: true, errorMessage: null });
    useContentUiStore.getState().clearTransferState();
    expect(useContentUiStore.getState().transferState).toEqual({ isLoading: false, errorMessage: null });
  });

  it("sets and clears last added content ID", () => {
    useContentUiStore.getState().setLastAddedContentId(asContentId(99));
    expect(useContentUiStore.getState().lastAddedContentId).toBe(99);
    useContentUiStore.getState().clearLastAddedContentId();
    expect(useContentUiStore.getState().lastAddedContentId).toBeNull();
  });

  it("sets and clears shared swap content IDs", () => {
    useContentUiStore.getState().setSharedSwapContentIds([asContentId(1), asContentId(2)], asLibraryId(10));
    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1, 2]);
    expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBe(10);
    useContentUiStore.getState().clearSharedSwapContentIds();
    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBeNull();
  });
});
