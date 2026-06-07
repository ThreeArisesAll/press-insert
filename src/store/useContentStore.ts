/**
 * Content UI state.
 *
 * This module owns:
 * - `useContentUiStore` — transient content-list UI state (hover, move loading,
 *   swap-source IDs, last-added tracking). NOT deprecated.
 * - Selector hooks: `useHoveredContentId`, `useMoveState`, `useLastAddedContentId`.
 *
 * Cross-library content move operations live in useContentDataStore:
 *   - moveContentsBetweenLibraries
 *   - moveContentBetweenLibraries
 *
 * The legacy `useContentStore` / `useLibraryStore` compatibility wrappers have
 * been removed. All consumers now import the domain stores directly:
 *   - useContentDataStore (contents, selectedContentId, focusContentId,
 *     moveContentsBetweenLibraries)
 *   - useLibraryStore (libraries, selectedLibraryId)
 *   - useContentUiStore (hover, move, swap, last-added)
 */

import { create } from "zustand";
import type { ContentId, LibraryId } from "../types";

export interface MoveState {
  isLoading: boolean;
  errorMessage: string | null;
}

interface ContentUiState {
  hoveredContentId: ContentId | null;
  moveState: MoveState;
  lastAddedContentId: ContentId | null;
  /** Shared swap source content IDs for cross-library move via library list */
  sharedSwapContentIds: ContentId[];
  /** Library ID of the swap source content(s), used to disable that library as a target */
  sharedSwapSourceLibraryId: LibraryId | null;
  setHoveredContentId: (id: ContentId | null) => void;
  setMoveState: (moveState: MoveState) => void;
  clearMoveState: () => void;
  setLastAddedContentId: (id: ContentId | null) => void;
  clearLastAddedContentId: () => void;
  setSharedSwapContentIds: (ids: ContentId[], sourceLibraryId: LibraryId | null) => void;
  clearSharedSwapContentIds: () => void;
}

const DEFAULT_MOVE_STATE: MoveState = { isLoading: false, errorMessage: null };

export const useContentUiStore = create<ContentUiState>()((set) => ({
  hoveredContentId: null,
  moveState: DEFAULT_MOVE_STATE,
  lastAddedContentId: null,
  sharedSwapContentIds: [],
  sharedSwapSourceLibraryId: null,
  setHoveredContentId: (id) => set({ hoveredContentId: id }),
  setMoveState: (moveState) => set({ moveState }),
  clearMoveState: () => set({ moveState: DEFAULT_MOVE_STATE }),
  setLastAddedContentId: (id) => set({ lastAddedContentId: id }),
  clearLastAddedContentId: () => set({ lastAddedContentId: null }),
  setSharedSwapContentIds: (ids, sourceLibraryId) =>
    set({ sharedSwapContentIds: ids, sharedSwapSourceLibraryId: sourceLibraryId }),
  clearSharedSwapContentIds: () => set({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null }),
}));

export const useHoveredContentId = () => useContentUiStore((state) => state.hoveredContentId);
export const useMoveState = () => useContentUiStore((state) => state.moveState);
export const useLastAddedContentId = () => useContentUiStore((state) => state.lastAddedContentId);
