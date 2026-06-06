/**
 * Content UI state and cross-library move operations.
 *
 * This module owns:
 * - `useContentUiStore` — transient content-list UI state (hover, move loading,
 *   swap-source IDs, last-added tracking). NOT deprecated.
 * - `moveContentBetweenLibraries` / `moveContentsBetweenLibraries` — optimistic
 *   cross-library content move with rollback on failure.
 * - Selector hooks: `useHoveredContentId`, `useMoveState`, `useLastAddedContentId`.
 *
 * The legacy `useContentStore` / `useLibraryStore` compatibility wrappers that
 * previously lived here have been removed. All consumers now import the domain
 * stores directly:
 *   - useContentDataStore (contents, selectedContentId, focusContentId)
 *   - useLibraryStore (libraries, selectedLibraryId)
 *   - useContentUiStore (hover, move, swap, last-added)
 */

import { create } from "zustand";
import { getContentsBulk, moveContentToLibrary } from "../api/tauri";
import { useContentDataStore } from "./useContentDataStore";
import type { Content } from "../types";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";

export interface MoveState {
  isLoading: boolean;
  errorMessage: string | null;
}

interface ContentUiState {
  hoveredContentId: number | null;
  moveState: MoveState;
  lastAddedContentId: number | null;
  /** Shared swap source content IDs for cross-library move via library list */
  sharedSwapContentIds: number[];
  /** Library ID of the swap source content(s), used to disable that library as a target */
  sharedSwapSourceLibraryId: number | null;
  setHoveredContentId: (id: number | null) => void;
  setMoveState: (moveState: MoveState) => void;
  clearMoveState: () => void;
  setLastAddedContentId: (id: number | null) => void;
  clearLastAddedContentId: () => void;
  setSharedSwapContentIds: (ids: number[], sourceLibraryId: number | null) => void;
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

const inFlightMoveContentIds = new Set<number>();

export async function moveContentBetweenLibraries(contentId: number, toLibraryId: number): Promise<void> {
  return moveContentsBetweenLibraries([contentId], toLibraryId);
}

export async function moveContentsBetweenLibraries(contentIds: number[], toLibraryId: number): Promise<void> {
  const uniqueContentIds = Array.from(new Set(contentIds));
  if (uniqueContentIds.length === 0) {
    return;
  }

  if (uniqueContentIds.some((contentId) => inFlightMoveContentIds.has(contentId))) {
    useContentUiStore
      .getState()
      .setMoveState({ isLoading: false, errorMessage: "Move operation is already in progress" });
    return;
  }

  const appState = useContentDataStore.getState();
  const contentById = new Map(appState.contents.map((content) => [content.id, content] as const));
  const requestedContents = uniqueContentIds
    .map((contentId) => contentById.get(contentId) ?? null)
    .filter((content): content is Content => content !== null);

  if (requestedContents.length !== uniqueContentIds.length) {
    useContentUiStore.getState().setMoveState({ isLoading: false, errorMessage: "Cannot find content to move" });
    return;
  }

  const movableContents = requestedContents.filter((content) => content.library_id !== toLibraryId);

  if (movableContents.length === 0) {
    useContentUiStore
      .getState()
      .setMoveState({
        isLoading: false,
        errorMessage:
          uniqueContentIds.length === 1 ?
            "Cannot move content within the same library"
          : "Selected content is already in the target library",
      });
    return;
  }

  const originalContents = appState.contents.map((content) => ({ ...content }));
  const originalSelectedContentId = appState.selectedContentId;
  const movableContentIds = movableContents.map((content) => content.id);
  const movableContentIdSet = new Set(movableContentIds);
  const affectedLibraryIds = Array.from(
    new Set([...movableContents.map((content) => content.library_id), toLibraryId]),
  );

  for (const contentId of movableContentIds) {
    inFlightMoveContentIds.add(contentId);
  }

  const optimisticContents = appState.contents
    .filter((content) => !movableContentIdSet.has(content.id))
    .concat(movableContents.map((content) => ({ ...content, library_id: toLibraryId })));

  useContentDataStore.getState().setContents(optimisticContents);
  useContentUiStore.getState().setMoveState({ isLoading: true, errorMessage: null });

  try {
    const movedContentsByOriginalId = new Map<number, Content>();
    // The single-item move path inserts at the top of its target section.
    // Execute in reverse so the final destination order matches the user's
    // current ordered selection instead of being inverted.
    for (const content of [...movableContents].reverse()) {
      const movedContent = await moveContentToLibrary(content.id, toLibraryId);
      movedContentsByOriginalId.set(content.id, movedContent);
    }

    let finalContents: Content[];

    try {
      const refreshedContents = await getContentsBulk(affectedLibraryIds);
      finalContents = mergeRefreshedLibrariesContents(useContentDataStore.getState().contents, refreshedContents);
    } catch (refreshError) {
      console.error("Failed to refresh libraries after batch move:", refreshError);
      finalContents = useContentDataStore
        .getState()
        .contents.filter((content) => !movableContentIdSet.has(content.id))
        .concat(
          movableContents
            .map((content) => movedContentsByOriginalId.get(content.id) ?? null)
            .filter((content): content is Content => content !== null),
        );
    }

    useContentDataStore.getState().setContents(finalContents);
    const nextSelectedContentId =
      originalSelectedContentId === null ? null : (
        (movedContentsByOriginalId.get(originalSelectedContentId)?.id ?? originalSelectedContentId)
      );
    useContentDataStore.getState().setSelectedContentId(nextSelectedContentId);
    useContentUiStore.getState().clearMoveState();
  } catch (error) {
    console.error("Failed to move contents between libraries:", error);
    const errorMessage = error instanceof Error ? error.message : "Failed to move content";

    try {
      const refreshedContents = await getContentsBulk(affectedLibraryIds);
      const recoveredContents = mergeRefreshedLibrariesContents(originalContents, refreshedContents);
      useContentDataStore.getState().setContents(recoveredContents);
      useContentDataStore
        .getState()
        .setSelectedContentId(
          (
            originalSelectedContentId !== null &&
              recoveredContents.some((content) => content.id === originalSelectedContentId)
          ) ?
            originalSelectedContentId
          : null,
        );
    } catch (refreshError) {
      console.error("Failed to recover libraries after batch move error:", refreshError);
      useContentDataStore.getState().setContents(originalContents);
      useContentDataStore.getState().setSelectedContentId(originalSelectedContentId);
    }

    useContentUiStore.getState().setMoveState({ isLoading: false, errorMessage });
  } finally {
    for (const contentId of movableContentIds) {
      inFlightMoveContentIds.delete(contentId);
    }
  }
}
