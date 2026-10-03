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
import { transferContentsToLibrary as transferContentsApi } from "../api";
import { errorMessage } from "../utils/errors";

import { updateCollectionItemWithTimestamp } from "./shared/updateCollectionItem";
import { mergeRefreshedLibrariesContents, mergeTransferredLibrariesContents } from "../utils/libraryContentSync";
import { useLibraryStore } from "./useLibraryStore";
import type { Content, ContentId, LibraryId } from "../types";

/**
 * Discriminated union for transferContentsToLibrary results.
 * The caller is responsible for updating UI state (e.g. transferState) based on the result.
 */
export type TransferResult =
  | { ok: true }
  | { ok: false; reason: "in-flight" | "not-found" | "same-library"; message: string }
  | { ok: false; reason: "api-error"; message: string };

export type TransferDataResult = { ok: true; movedContentIds: ContentId[] } | Exclude<TransferResult, { ok: true }>;

function resolveSelectedContentId(contents: Content[], selectedContentId: ContentId | null): ContentId | null {
  if (selectedContentId === null) {
    return null;
  }
  return contents.some((content) => content.id === selectedContentId) ? selectedContentId : null;
}

// A user transfer is one operation. Its deletion facts live only until that
// operation finishes; ordinary query snapshots cannot establish deletion intent.
let activeTransfer: {
  deletedContentIds: Set<ContentId>;
  clearedLibraryIds: Set<LibraryId>;
  requestedContentIds: ContentId[];
  targetLibraryId: LibraryId;
  targetAbsenceWitnesses: Map<ContentId, number>;
} | null = null;

export interface ContentDataStoreState {
  contents: Content[];
  selectedContentId: ContentId | null;
  /** Keyboard focus ID used for Shift+Arrow range extension. Falls back to selectedContentId when null. */
  focusContentId: ContentId | null;

  setContents: (contents: Content[]) => void;
  refreshLibrariesContents: (queriedLibraryIds: LibraryId[], contents: Content[]) => void;
  createContent: (content: Content) => void;
  updateContent: (
    id: ContentId,
    updates: Partial<Omit<Content, "id" | "library_id" | "position" | "created_at">>,
  ) => void;
  deleteContent: (id: ContentId) => void;
  setSelectedContentId: (id: ContentId | null) => void;
  setFocusContentId: (id: ContentId | null) => void;
  removeContentsByLibrary: (libraryId: LibraryId) => void;
  transferContentsToLibrary: (contentIds: ContentId[], toLibraryId: LibraryId) => Promise<TransferDataResult>;
}

export const useContentDataStore = create<ContentDataStoreState>()((set, get) => ({
  contents: [],
  selectedContentId: null,
  focusContentId: null,

  setContents: (contents) =>
    set((state) => ({
      contents,
      selectedContentId: resolveSelectedContentId(contents, state.selectedContentId),
      focusContentId: resolveSelectedContentId(contents, state.focusContentId),
    })),
  refreshLibrariesContents: (queriedLibraryIds, contents) => {
    const transfer = activeTransfer;
    if (transfer && queriedLibraryIds.includes(transfer.targetLibraryId)) {
      const targetContents = contents.filter((content) => content.library_id === transfer.targetLibraryId);
      const presentIds = new Set(targetContents.map((content) => content.id));
      const maxObservedId = targetContents.reduce((max, content) => Math.max(max, content.id), 0);
      for (const id of transfer.requestedContentIds) {
        if (!presentIds.has(id)) {
          transfer.targetAbsenceWitnesses.set(
            id,
            Math.max(transfer.targetAbsenceWitnesses.get(id) ?? 0, maxObservedId),
          );
        }
      }
    }
    get().setContents(mergeRefreshedLibrariesContents(get().contents, contents, queriedLibraryIds));
  },
  createContent: (content) => set((state) => ({ contents: [...state.contents, content] })),
  updateContent: (id, updates) => {
    // Complete edit and thumbnail responses carry placement captured before a
    // later move. This action updates payload while retaining current placement.
    const {
      id: _id,
      library_id: _libraryId,
      position: _position,
      created_at: _createdAt,
      ...payloadUpdates
    } = updates as Partial<Content>;
    set((state) => ({ contents: updateCollectionItemWithTimestamp(state.contents, id, payloadUpdates) }));
  },
  deleteContent: (id) => {
    activeTransfer?.deletedContentIds.add(id);
    set((state) => ({
      contents: state.contents.filter((content) => content.id !== id),
      selectedContentId: state.selectedContentId === id ? null : state.selectedContentId,
      focusContentId: state.focusContentId === id ? null : state.focusContentId,
    }));
  },
  setSelectedContentId: (selectedContentId) => set({ selectedContentId }),
  setFocusContentId: (focusContentId) => set({ focusContentId }),
  removeContentsByLibrary: (libraryId) => {
    activeTransfer?.clearedLibraryIds.add(libraryId);
    set((state) => {
      const contents = state.contents.filter((content) => content.library_id !== libraryId);
      return {
        contents,
        selectedContentId: resolveSelectedContentId(contents, state.selectedContentId),
        focusContentId: resolveSelectedContentId(contents, state.focusContentId),
      };
    });
  },

  transferContentsToLibrary: async (contentIds, toLibraryId) => {
    const uniqueContentIds = [...new Set(contentIds)];
    if (uniqueContentIds.length === 0) return { ok: true, movedContentIds: [] };
    if (activeTransfer) {
      return { ok: false, reason: "in-flight", message: "Transfer operation is already in progress" };
    }

    const startContents = get().contents;
    const contentById = new Map(startContents.map((content) => [content.id, content]));
    const requestedContents = uniqueContentIds.map((id) => contentById.get(id));
    if (requestedContents.some((content) => !content)) {
      return { ok: false, reason: "not-found", message: "Cannot find content to transfer" };
    }
    if (requestedContents.every((content) => content?.library_id === toLibraryId)) {
      return {
        ok: false,
        reason: "same-library",
        message:
          uniqueContentIds.length === 1 ?
            "Cannot transfer content within the same library"
          : "Selected content is already in the target library",
      };
    }

    const startLibraryIds = useLibraryStore.getState().libraries.map((library) => library.id);
    const transfer = {
      deletedContentIds: new Set<ContentId>(),
      clearedLibraryIds: new Set<LibraryId>(),
      requestedContentIds: uniqueContentIds,
      targetLibraryId: toLibraryId,
      targetAbsenceWitnesses: new Map<ContentId, number>(),
    };
    activeTransfer = transfer;
    try {
      const result = await transferContentsApi(uniqueContentIds, toLibraryId);
      const currentLibraryIds = new Set(useLibraryStore.getState().libraries.map((library) => library.id));
      const deletedContentIds = new Set([
        ...transfer.deletedContentIds,
        ...result.moved_content_ids.filter(
          (id) => (transfer.targetAbsenceWitnesses.get(id) ?? 0) > result.content_id_watermark,
        ),
      ]);
      const contents = mergeTransferredLibrariesContents(startContents, get().contents, result, {
        deletedContentIds,
        clearedLibraryIds: transfer.clearedLibraryIds,
        deletedLibraryIds: new Set(startLibraryIds.filter((id) => !currentLibraryIds.has(id))),
      });
      // Commit data synchronously with the merge. The coordinated action owns
      // selection pruning, so its captured selection remains comparable.
      set({ contents });
      return { ok: true, movedContentIds: result.moved_content_ids };
    } catch (error) {
      console.error("Failed to transfer contents between libraries:", error);
      return { ok: false, reason: "api-error", message: errorMessage(error) || "Failed to transfer content" };
    } finally {
      activeTransfer = null;
    }
  },
}));

export const useContents = () => useContentDataStore((state) => state.contents);
