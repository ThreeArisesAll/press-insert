/**
 * Content data state slice.
 *
 * Owns the in-memory content list and the keyboard-driven selection state
 * (selected + focus IDs for Shift+Arrow range extension). `contents` and
 * `selectedContentId` are loaded from the database via useDataLoader and
 * intentionally not persisted to localStorage; only `selectedContentId`
 * is persisted as part of the "remember last active selection" feature in
 * non-Tauri environments (kept in sync with useLibraryStore).
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getContentsBulk, moveContentToLibrary } from "../api";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import { updateCollectionItemWithTimestamp } from "./shared/updateCollectionItem";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import type { Content, ContentId, LibraryId } from "../types";

/**
 * Discriminated union for moveContentsBetweenLibraries results.
 * The caller is responsible for updating UI state (e.g. moveState) based on the result.
 */
export type MoveResult =
  | { ok: true }
  | { ok: false; reason: "in-flight" | "not-found" | "same-library"; message: string }
  | { ok: false; reason: "api-error"; message: string };

function resolveSelectedContentId(contents: Content[], selectedContentId: ContentId | null): ContentId | null {
  if (selectedContentId === null) {
    return null;
  }
  return contents.some((content) => content.id === selectedContentId) ? selectedContentId : null;
}

const inFlightMoveContentIds = new Set<ContentId>();

export interface ContentDataStoreState {
  contents: Content[];
  selectedContentId: ContentId | null;
  /** Keyboard focus ID used for Shift+Arrow range extension. Falls back to selectedContentId when null. */
  focusContentId: ContentId | null;

  setContents: (contents: Content[]) => void;
  createContent: (content: Content) => void;
  updateContent: (id: ContentId, updates: Partial<Omit<Content, "id" | "created_at">>) => void;
  deleteContent: (id: ContentId) => void;
  setSelectedContentId: (id: ContentId | null) => void;
  setFocusContentId: (id: ContentId | null) => void;
  removeContentsByLibrary: (libraryId: LibraryId) => void;
  moveContentBetweenLibraries: (contentId: ContentId, toLibraryId: LibraryId) => Promise<MoveResult>;
  moveContentsBetweenLibraries: (contentIds: ContentId[], toLibraryId: LibraryId) => Promise<MoveResult>;
}

export const useContentDataStore = create<ContentDataStoreState>()(
  persist(
    (set, get) => ({
      contents: [],
      selectedContentId: null,
      focusContentId: null,

      setContents: (contents) =>
        set((state) => ({ contents, selectedContentId: resolveSelectedContentId(contents, state.selectedContentId) })),
      createContent: (content) => set((state) => ({ contents: [...state.contents, content] })),
      updateContent: (id, updates) =>
        set((state) => ({ contents: updateCollectionItemWithTimestamp(state.contents, id, updates) })),
      deleteContent: (id) =>
        set((state) => ({
          contents: state.contents.filter((content) => content.id !== id),
          selectedContentId: state.selectedContentId === id ? null : state.selectedContentId,
        })),
      setSelectedContentId: (selectedContentId) => set({ selectedContentId }),
      setFocusContentId: (focusContentId) => set({ focusContentId }),
      removeContentsByLibrary: (libraryId) =>
        set((state) => ({ contents: state.contents.filter((content) => content.library_id !== libraryId) })),

      moveContentsBetweenLibraries: async (contentIds, toLibraryId) => {
        const uniqueContentIds = Array.from(new Set(contentIds));
        if (uniqueContentIds.length === 0) {
          return { ok: true as const };
        }

        if (uniqueContentIds.some((contentId) => inFlightMoveContentIds.has(contentId))) {
          return {
            ok: false as const,
            reason: "in-flight" as const,
            message: "Move operation is already in progress",
          };
        }

        const currentState = get();
        const contentById = new Map(currentState.contents.map((content) => [content.id, content] as const));
        const requestedContents = uniqueContentIds
          .map((contentId) => contentById.get(contentId) ?? null)
          .filter((content): content is Content => content !== null);

        if (requestedContents.length !== uniqueContentIds.length) {
          return {
            ok: false as const,
            reason: "not-found" as const,
            message: "Cannot find content to move",
          };
        }

        const movableContents = requestedContents.filter((content) => content.library_id !== toLibraryId);

        if (movableContents.length === 0) {
          return {
            ok: false as const,
            reason: "same-library" as const,
            message:
              uniqueContentIds.length === 1
                ? "Cannot move content within the same library"
                : "Selected content is already in the target library",
          };
        }

        const originalContents = currentState.contents.map((content) => ({ ...content }));
        const originalSelectedContentId = currentState.selectedContentId;
        const movableContentIds = movableContents.map((content) => content.id);
        const movableContentIdSet = new Set(movableContentIds);
        const affectedLibraryIds = Array.from(
          new Set([...movableContents.map((content) => content.library_id), toLibraryId]),
        );

        for (const contentId of movableContentIds) {
          inFlightMoveContentIds.add(contentId);
        }

        const optimisticContents = currentState.contents
          .filter((content) => !movableContentIdSet.has(content.id))
          .concat(movableContents.map((content) => ({ ...content, library_id: toLibraryId })));

        get().setContents(optimisticContents);

        try {
          const movedContentsByOriginalId = new Map<ContentId, Content>();
          for (const content of [...movableContents].reverse()) {
            const movedContent = await moveContentToLibrary(content.id, toLibraryId);
            movedContentsByOriginalId.set(content.id, movedContent);
          }

          let finalContents: Content[];

          try {
            const refreshedContents = await getContentsBulk(affectedLibraryIds);
            finalContents = mergeRefreshedLibrariesContents(get().contents, refreshedContents);
          } catch (refreshError) {
            console.error("Failed to refresh libraries after batch move:", refreshError);
            finalContents = get()
              .contents.filter((content) => !movableContentIdSet.has(content.id))
              .concat(
                movableContents
                  .map((content) => movedContentsByOriginalId.get(content.id) ?? null)
                  .filter((content): content is Content => content !== null),
              );
          }

          get().setContents(finalContents);
          const nextSelectedContentId =
            originalSelectedContentId === null
              ? null
              : (movedContentsByOriginalId.get(originalSelectedContentId)?.id ?? originalSelectedContentId);
          get().setSelectedContentId(nextSelectedContentId);
          return { ok: true as const };
        } catch (error) {
          console.error("Failed to move contents between libraries:", error);
          const errorMessage = error instanceof Error ? error.message : "Failed to move content";

          try {
            const refreshedContents = await getContentsBulk(affectedLibraryIds);
            const recoveredContents = mergeRefreshedLibrariesContents(originalContents, refreshedContents);
            get().setContents(recoveredContents);
            get().setSelectedContentId(
              originalSelectedContentId !== null &&
                recoveredContents.some((content) => content.id === originalSelectedContentId)
                ? originalSelectedContentId
                : null,
            );
          } catch (refreshError) {
            console.error("Failed to recover libraries after batch move error:", refreshError);
            get().setContents(originalContents);
            get().setSelectedContentId(originalSelectedContentId);
          }

          return { ok: false as const, reason: "api-error" as const, message: errorMessage };
        } finally {
          for (const contentId of movableContentIds) {
            inFlightMoveContentIds.delete(contentId);
          }
        }
      },

      moveContentBetweenLibraries: async (contentId, toLibraryId) => {
        return get().moveContentsBetweenLibraries([contentId], toLibraryId);
      },
    }),
    {
      name: "press-insert-content-storage",
      partialize: (state) => {
        if (isTauriEnvironment()) {
          return {};
        }
        return { contents: state.contents, selectedContentId: state.selectedContentId };
      },
    },
  ),
);

export const useContents = () => useContentDataStore((state) => state.contents);

export const useContentActions = () =>
  useContentDataStore((state) => ({
    setContents: state.setContents,
    createContent: state.createContent,
    updateContent: state.updateContent,
    deleteContent: state.deleteContent,
    setSelectedContentId: state.setSelectedContentId,
    setFocusContentId: state.setFocusContentId,
  }));

/**
 * Move a single piece of content to another library.
 * Wraps the store method so it can be imported as a named export.
 * The caller is responsible for managing UI moveState based on the returned MoveResult.
 */
export async function moveContentBetweenLibraries(contentId: ContentId, toLibraryId: LibraryId): Promise<MoveResult> {
  return useContentDataStore.getState().moveContentBetweenLibraries(contentId, toLibraryId);
}

/**
 * Move multiple pieces of content to another library, with optimistic updates
 * and rollback on failure.
 * Wraps the store method so it can be imported as a named export.
 * The caller is responsible for managing UI moveState based on the returned MoveResult.
 */
export async function moveContentsBetweenLibraries(
  contentIds: ContentId[],
  toLibraryId: LibraryId,
): Promise<MoveResult> {
  return useContentDataStore.getState().moveContentsBetweenLibraries(contentIds, toLibraryId);
}
