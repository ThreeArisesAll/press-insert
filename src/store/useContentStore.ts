/**
 * Content UI state.
 *
 * This module owns:
 * - `useContentUiStore` — transient content-list UI state (hover, transfer loading,
 *   swap-source IDs, last-added tracking). NOT deprecated.
 * - Selector hooks: `useHoveredContentId`, `useTransferState`, `useLastAddedContentId`.
 *
 * Cross-library content transfer operations live in useContentDataStore:
 *   - transferContentsToLibrary
 *
 * The legacy `useContentStore` / `useLibraryStore` compatibility wrappers have
 * been removed. All consumers now import the domain stores directly:
 *   - useContentDataStore (contents, selectedContentId, focusContentId,
 *     transferContentsToLibrary)
 *   - useLibraryStore (libraries, selectedLibraryId)
 *   - useContentUiStore (hover, transfer, swap, last-added)
 */

import { create } from "zustand";
import type { ContentId, LibraryId } from "../types";

export interface TransferState {
  isLoading: boolean;
  errorMessage: string | null;
}

interface ContentUiState {
  hoveredContentId: ContentId | null;
  transferState: TransferState;
  lastAddedContentId: ContentId | null;
  /** Shared swap source content IDs for cross-library transfer via library management bar */
  sharedSwapContentIds: ContentId[];
  /** Library ID of the swap source content(s), used to disable that library as a target */
  sharedSwapSourceLibraryId: LibraryId | null;
  setHoveredContentId: (id: ContentId | null) => void;
  setTransferState: (transferState: TransferState) => void;
  clearTransferState: () => void;
  setLastAddedContentId: (id: ContentId | null) => void;
  clearLastAddedContentId: () => void;
  setSharedSwapContentIds: (ids: ContentId[], sourceLibraryId: LibraryId | null) => void;
  clearSharedSwapContentIds: () => void;
}

const DEFAULT_TRANSFER_STATE: TransferState = { isLoading: false, errorMessage: null };

export const useContentUiStore = create<ContentUiState>()((set) => ({
  hoveredContentId: null,
  transferState: DEFAULT_TRANSFER_STATE,
  lastAddedContentId: null,
  sharedSwapContentIds: [],
  sharedSwapSourceLibraryId: null,
  setHoveredContentId: (id) => set({ hoveredContentId: id }),
  setTransferState: (transferState) => set({ transferState }),
  clearTransferState: () => set({ transferState: DEFAULT_TRANSFER_STATE }),
  setLastAddedContentId: (id) => set({ lastAddedContentId: id }),
  clearLastAddedContentId: () => set({ lastAddedContentId: null }),
  setSharedSwapContentIds: (ids, sourceLibraryId) =>
    set({ sharedSwapContentIds: ids, sharedSwapSourceLibraryId: sourceLibraryId }),
  clearSharedSwapContentIds: () => set({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null }),
}));

export const useHoveredContentId = () => useContentUiStore((state) => state.hoveredContentId);
export const useTransferState = () => useContentUiStore((state) => state.transferState);
export const useLastAddedContentId = () => useContentUiStore((state) => state.lastAddedContentId);
