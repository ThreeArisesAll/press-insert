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
import { getContents, getContentsBulk, getLibraries, transferContentsToLibrary as transferContentsApi } from "../api";
import { errorMessage } from "../utils/errors";

import { updateCollectionItemWithTimestamp } from "./shared/updateCollectionItem";
import {
  mergeTransferredLibrariesContents,
  changedContentFields,
  mergeQueriedContents,
  mergeQueriedLibraries,
} from "../utils/libraryContentSync";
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
interface PendingTransfer {
  deletedContentIds: Set<ContentId>;
  clearedLibraryIds: Set<LibraryId>;
  requestedContentIds: ContentId[];
  targetLibraryId: LibraryId;
  targetAbsenceWitnesses: Map<ContentId, number>;
  laterPresenceWitnesses: Map<ContentId, number>;
  changedFields: Map<ContentId, Set<keyof Content>>;
}

let activeTransfer: PendingTransfer | null = null;

interface TransferQueryStart {
  transfer: PendingTransfer;
  absenceWitnesses: ReadonlyMap<ContentId, number>;
}

// Query identity is shared by every entry point in this WebView. Deletion
// facts are bounded by the lifetime of pending reads, including create/delete
// pairs that were not present in the request's starting snapshot.
const pendingReads = new Set<{
  deletedIds: Set<ContentId>;
  clearedIds: Set<LibraryId>;
  changedFields: Map<ContentId, Set<keyof Content>>;
}>();
let nextReadId = 0;
let latestFullRead = 0;
const latestLibraryReads = new Map<LibraryId, number>();

export async function refreshLibraryData(libraryId?: LibraryId): Promise<Content[] | null> {
  const requestId = ++nextReadId;
  const startLibraries = useLibraryStore.getState().libraries;
  let startContents = useContentDataStore.getState().contents;
  const facts = {
    deletedIds: new Set<ContentId>(),
    clearedIds: new Set<LibraryId>(),
    changedFields: new Map<ContentId, Set<keyof Content>>(),
  };
  const deletedLibraries = new Set<LibraryId>();
  const unlisten = useLibraryStore.subscribe((state, previous) => {
    const currentIds = new Set(state.libraries.map((library) => library.id));
    for (const library of previous.libraries) if (!currentIds.has(library.id)) deletedLibraries.add(library.id);
  });
  pendingReads.add(facts);
  if (libraryId === undefined) latestFullRead = requestId;
  for (const id of libraryId === undefined ? startLibraries.map((library) => library.id) : [libraryId])
    latestLibraryReads.set(id, requestId);
  try {
    const libraries = libraryId === undefined ? await getLibraries() : null;
    const queriedIds = libraries ? libraries.map((library) => library.id) : [libraryId!];
    for (const id of queriedIds) latestLibraryReads.set(id, Math.max(requestId, latestLibraryReads.get(id) ?? 0));
    let queryStart: TransferQueryStart | null = null;
    const queryContents = () => {
      queryStart =
        activeTransfer ?
          { transfer: activeTransfer, absenceWitnesses: new Map(activeTransfer.targetAbsenceWitnesses) }
        : null;
      return (
        libraryId === undefined ?
          queriedIds.length ?
            getContentsBulk(queriedIds)
          : Promise.resolve([])
        : getContents(libraryId)
      );
    };
    let queried = await queryContents();
    while (true) {
      if (libraries && requestId !== latestFullRead) return null;
      const current = useContentDataStore.getState().contents;
      const scope = queriedIds.filter((id) => latestLibraryReads.get(id) === requestId && !deletedLibraries.has(id));
      observeTransferQuery(scope, queried, queryStart, false);
      const startById = new Map(startContents.map((content) => [content.id, content]));
      const presentIds = new Set(queried.map((content) => content.id));
      const ambiguousAbsence = current.some(
        (content) =>
          scope.includes(content.library_id) &&
          !facts.deletedIds.has(content.id) &&
          !presentIds.has(content.id) &&
          content !== startById.get(content.id),
      );
      if (!ambiguousAbsence) break;
      // A missing row may be an old snapshot or a later capacity eviction.
      // Read after the acknowledged edit/creation before deciding existence.
      startContents = current;
      facts.clearedIds.clear();
      // Rebase existence only: placement writers may still be persisting, so
      // their field intent remains owned by this read until it completes.
      queried = await queryContents();
    }
    if (libraries && requestId !== latestFullRead) return null;
    if (libraries) {
      useLibraryStore
        .getState()
        .setLibraries(
          mergeQueriedLibraries(startLibraries, useLibraryStore.getState().libraries, libraries, deletedLibraries),
        );
      const remaining = new Set(useLibraryStore.getState().libraries.map((library) => library.id));
      for (const id of new Set(useContentDataStore.getState().contents.map((content) => content.library_id)))
        if (!remaining.has(id)) useContentDataStore.getState().removeContentsByLibrary(id);
    }
    const remaining = new Set(useLibraryStore.getState().libraries.map((library) => library.id));
    const acceptedIds = queriedIds.filter((id) => latestLibraryReads.get(id) === requestId && remaining.has(id));
    if (acceptedIds.length === 0) return libraries && queriedIds.length === 0 ? [] : null;
    const state = useContentDataStore.getState();
    const merged = mergeQueriedContents(
      startContents,
      state.contents,
      queried,
      acceptedIds,
      facts.deletedIds,
      facts.clearedIds,
      facts.changedFields,
    );
    state.setContents(merged);
    observeTransferQuery(acceptedIds, queried, queryStart, true);
    return merged.filter((content) => acceptedIds.includes(content.library_id));
  } finally {
    pendingReads.delete(facts);
    unlisten();
    if (pendingReads.size === 0) latestLibraryReads.clear();
  }
}

function observeTransferQuery(
  queriedLibraryIds: LibraryId[],
  contents: Content[],
  queryStart: TransferQueryStart | null,
  acceptPresence: boolean,
) {
  const transfer = activeTransfer;
  if (!transfer) return;
  if (acceptPresence && queryStart?.transfer === transfer) {
    const presentIds = new Set(
      contents.filter((content) => queriedLibraryIds.includes(content.library_id)).map((content) => content.id),
    );
    for (const id of transfer.requestedContentIds) {
      const earlierAbsence = queryStart.absenceWitnesses.get(id);
      if (presentIds.has(id) && earlierAbsence !== undefined)
        transfer.laterPresenceWitnesses.set(id, Math.max(transfer.laterPresenceWitnesses.get(id) ?? 0, earlierAbsence));
    }
  }
  if (!queriedLibraryIds.includes(transfer.targetLibraryId)) return;
  const targetContents = contents.filter((content) => content.library_id === transfer.targetLibraryId);
  const presentIds = new Set(targetContents.map((content) => content.id));
  const maxObservedId = targetContents.reduce((max, content) => Math.max(max, content.id), 0);
  for (const id of transfer.requestedContentIds)
    if (!presentIds.has(id))
      transfer.targetAbsenceWitnesses.set(id, Math.max(transfer.targetAbsenceWitnesses.get(id) ?? 0, maxObservedId));
}

export interface ContentDataStoreState {
  contents: Content[];
  selectedContentId: ContentId | null;
  /** Keyboard focus ID used for Shift+Arrow range extension. Falls back to selectedContentId when null. */
  focusContentId: ContentId | null;

  setContents: (contents: Content[]) => void;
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
    for (const read of pendingReads) read.deletedIds.add(id);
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
    for (const read of pendingReads) read.clearedIds.add(libraryId);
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
      laterPresenceWitnesses: new Map<ContentId, number>(),
      changedFields: new Map<ContentId, Set<keyof Content>>(),
    };
    activeTransfer = transfer;
    try {
      const result = await transferContentsApi(uniqueContentIds, toLibraryId);
      const currentLibraryIds = new Set(useLibraryStore.getState().libraries.map((library) => library.id));
      const currentContents = get().contents;
      const currentById = new Map(currentContents.map((content) => [content.id, content]));
      // A query started after proven target absence is causally newer than
      // this batch, even if the row has since moved back to its original library.
      const confirmedLaterContentIds = new Set(
        result.moved_content_ids.filter(
          (id) => currentById.has(id) && (transfer.laterPresenceWitnesses.get(id) ?? 0) > result.content_id_watermark,
        ),
      );
      const deletedContentIds = new Set([
        ...transfer.deletedContentIds,
        ...result.moved_content_ids.filter((id) => {
          const current = currentById.get(id);
          const movedElsewhere =
            current && current.library_id !== toLibraryId && current.library_id !== contentById.get(id)?.library_id;
          // A newer target snapshot proves target absence only. A subsequent
          // move into another library still owns the row's current placement.
          return (
            !movedElsewhere &&
            !confirmedLaterContentIds.has(id) &&
            (transfer.targetAbsenceWitnesses.get(id) ?? 0) > result.content_id_watermark
          );
        }),
      ]);
      const contents = mergeTransferredLibrariesContents(startContents, currentContents, result, {
        deletedContentIds,
        clearedLibraryIds: transfer.clearedLibraryIds,
        deletedLibraryIds: new Set(startLibraryIds.filter((id) => !currentLibraryIds.has(id))),
        confirmedLaterContentIds,
        changedFields: transfer.changedFields,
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

// Retain field-write intent even when A → B → A ends at the starting baseline.
// Facts live only while a read or transfer is pending, for payload and placement.
useContentDataStore.subscribe((state, previous) => {
  const owners = [...pendingReads, ...(activeTransfer ? [activeTransfer] : [])];
  if (owners.length === 0 || state.contents === previous.contents) return;
  const previousById = new Map(previous.contents.map((content) => [content.id, content]));
  for (const content of state.contents) {
    const prior = previousById.get(content.id);
    if (!prior || prior === content) continue;
    const changed = changedContentFields(prior, content);
    if (changed.size === 0) continue;
    for (const read of owners) {
      const fields = read.changedFields.get(content.id) ?? new Set<keyof Content>();
      for (const field of changed) fields.add(field);
      read.changedFields.set(content.id, fields);
    }
  }
});

export const useContents = () => useContentDataStore((state) => state.contents);
