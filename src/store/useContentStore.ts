/**
 * Compatibility stores backed by the authoritative app store plus a small UI-only store.
 *
 * `useAppStore` owns domain data.
 * `useContentUiStore` owns transient content-list UI state.
 * `useContentStore` / `useLibraryStore` expose a merged compatibility surface for
 * older callers that still expect a single store hook with Zustand-style helpers.
 */

import { create } from "zustand";
import { getContentsBulk, moveContentToLibrary } from "../api/tauri";
import { useAppStore } from "./useAppStore";
import type { Content, Library } from "../types";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import { sortContentsForDisplay } from "../utils/contentReorder";

export interface DragState {
  isLoading: boolean;
  errorMessage: string | null;
}

interface ContentUiState {
  hoveredContentId: number | null;
  dragState: DragState;
  lastAddedContentId: number | null;
  setHoveredContentId: (id: number | null) => void;
  setDragState: (dragState: DragState) => void;
  clearDragState: () => void;
  setLastAddedContentId: (id: number | null) => void;
  clearLastAddedContentId: () => void;
}

type ContentStoreShape = {
  contents: Content[];
  selectedContentId: number | null;
  hoveredContentId: number | null;
  dragState: DragState;
  lastAddedContentId: number | null;
  setContents: (contents: Content[]) => void;
  createContent: (content: Content) => void;
  updateContent: (id: number, updates: Partial<Content>) => void;
  removeContent: (id: number) => void;
  removeContentsByLibrary: (libraryId: number) => void;
  reorderContents: (contents: Content[]) => void;
  setSelectedContentId: (id: number | null) => void;
  setHoveredContentId: (id: number | null) => void;
  clearDragState: () => void;
  moveContentBetweenLibraries: (contentId: number, toLibraryId: number) => Promise<void>;
  moveContentsBetweenLibraries: (contentIds: number[], toLibraryId: number) => Promise<void>;
  setLastAddedContentId: (id: number | null) => void;
  clearLastAddedContentId: () => void;
  getSortedContents: () => Content[];
};

type LibraryStoreShape = {
  libraries: Library[];
  selectedLibraryId: number | null;
  setLibraries: (libraries: Library[]) => void;
  createLibrary: (library: Library) => void;
  updateLibrary: (id: number, updates: Partial<Library>) => void;
  removeLibrary: (id: number) => void;
  reorderLibraries: (libraries: Library[]) => void;
  setSelectedLibraryId: (id: number | null) => void;
  getSelectedLibrary: () => Library | null;
};

const DEFAULT_DRAG_STATE: DragState = { isLoading: false, errorMessage: null };

export const useContentUiStore = create<ContentUiState>()((set) => ({
  hoveredContentId: null,
  dragState: DEFAULT_DRAG_STATE,
  lastAddedContentId: null,
  setHoveredContentId: (id) => set({ hoveredContentId: id }),
  setDragState: (dragState) => set({ dragState }),
  clearDragState: () => set({ dragState: DEFAULT_DRAG_STATE }),
  setLastAddedContentId: (id) => set({ lastAddedContentId: id }),
  clearLastAddedContentId: () => set({ lastAddedContentId: null }),
}));

export const useHoveredContentId = () => useContentUiStore((state) => state.hoveredContentId);
export const useDragState = () => useContentUiStore((state) => state.dragState);
export const useLastAddedContentId = () => useContentUiStore((state) => state.lastAddedContentId);

const inFlightMoveContentIds = new Set<number>();

export async function moveContentBetweenLibraries(
  contentId: number,
  toLibraryId: number,
): Promise<void> {
  return moveContentsBetweenLibraries([contentId], toLibraryId);
}

export async function moveContentsBetweenLibraries(
  contentIds: number[],
  toLibraryId: number,
): Promise<void> {
  const uniqueContentIds = Array.from(new Set(contentIds));
  if (uniqueContentIds.length === 0) {
    return;
  }

  if (uniqueContentIds.some((contentId) => inFlightMoveContentIds.has(contentId))) {
    useContentUiStore.getState().setDragState({
      isLoading: false,
      errorMessage: "Move operation is already in progress",
    });
    return;
  }

  const appState = useAppStore.getState();
  const contentById = new Map(appState.contents.map((content) => [content.id, content] as const));
  const requestedContents = uniqueContentIds
    .map((contentId) => contentById.get(contentId) ?? null)
    .filter((content): content is Content => content !== null);

  if (requestedContents.length !== uniqueContentIds.length) {
    useContentUiStore.getState().setDragState({
      isLoading: false,
      errorMessage: "Cannot find content to move",
    });
    return;
  }

  const movableContents = requestedContents.filter((content) => content.library_id !== toLibraryId);

  if (movableContents.length === 0) {
    useContentUiStore.getState().setDragState({
      isLoading: false,
      errorMessage:
        uniqueContentIds.length === 1
          ? "Cannot move content within the same library"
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

  useAppStore.getState().setContents(optimisticContents);
  useContentUiStore.getState().setDragState({ isLoading: true, errorMessage: null });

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
      finalContents = mergeRefreshedLibrariesContents(
        useAppStore.getState().contents,
        refreshedContents,
      );
    } catch (refreshError) {
      console.error("Failed to refresh libraries after batch move:", refreshError);
      finalContents = useAppStore
        .getState()
        .contents.filter((content) => !movableContentIdSet.has(content.id))
        .concat(
          movableContents
            .map((content) => movedContentsByOriginalId.get(content.id) ?? null)
            .filter((content): content is Content => content !== null),
        );
    }

    useAppStore.getState().setContents(finalContents);
    const nextSelectedContentId =
      originalSelectedContentId === null
        ? null
        : (movedContentsByOriginalId.get(originalSelectedContentId)?.id ??
          originalSelectedContentId);
    useAppStore.getState().setSelectedContentId(nextSelectedContentId);
    useContentUiStore.getState().clearDragState();
  } catch (error) {
    console.error("Failed to move contents between libraries:", error);
    const errorMessage = error instanceof Error ? error.message : "Failed to move content";

    try {
      const refreshedContents = await getContentsBulk(affectedLibraryIds);
      const recoveredContents = mergeRefreshedLibrariesContents(
        originalContents,
        refreshedContents,
      );
      useAppStore.getState().setContents(recoveredContents);
      useAppStore
        .getState()
        .setSelectedContentId(
          originalSelectedContentId !== null &&
            recoveredContents.some((content) => content.id === originalSelectedContentId)
            ? originalSelectedContentId
            : null,
        );
    } catch (refreshError) {
      console.error("Failed to recover libraries after batch move error:", refreshError);
      useAppStore.getState().setContents(originalContents);
      useAppStore.getState().setSelectedContentId(originalSelectedContentId);
    }

    useContentUiStore.getState().setDragState({ isLoading: false, errorMessage });
  } finally {
    for (const contentId of movableContentIds) {
      inFlightMoveContentIds.delete(contentId);
    }
  }
}

function getContentStoreFields(): Pick<
  ContentStoreShape,
  "contents" | "selectedContentId" | "hoveredContentId" | "dragState" | "lastAddedContentId"
> {
  const appState = useAppStore.getState();
  const uiState = useContentUiStore.getState();

  return {
    contents: appState.contents,
    selectedContentId: appState.selectedContentId,
    hoveredContentId: uiState.hoveredContentId,
    dragState: uiState.dragState,
    lastAddedContentId: uiState.lastAddedContentId,
  };
}

function getLibraryStoreFields(): Pick<LibraryStoreShape, "libraries" | "selectedLibraryId"> {
  const appState = useAppStore.getState();

  return {
    libraries: appState.libraries,
    selectedLibraryId: appState.selectedLibraryId,
  };
}

const contentStoreActions: Omit<
  ContentStoreShape,
  "contents" | "selectedContentId" | "hoveredContentId" | "dragState" | "lastAddedContentId"
> = {
  setContents: (contents) => {
    useAppStore.getState().setContents(contents);
  },
  createContent: (content) => {
    useAppStore.getState().createContent(content);
  },
  updateContent: (id, updates) => {
    useAppStore.getState().updateContent(id, updates);
  },
  removeContent: (id) => {
    useAppStore.getState().deleteContent(id);
  },
  removeContentsByLibrary: (libraryId) => {
    const nextContents = useAppStore
      .getState()
      .contents.filter((content) => content.library_id !== libraryId);
    useAppStore.getState().setContents(nextContents);
  },
  reorderContents: (contents) => {
    useAppStore.getState().setContents(contents);
  },
  setSelectedContentId: (id) => {
    useAppStore.getState().setSelectedContentId(id);
  },
  setHoveredContentId: (id) => {
    useContentUiStore.getState().setHoveredContentId(id);
  },
  clearDragState: () => {
    useContentUiStore.getState().clearDragState();
  },
  moveContentBetweenLibraries,
  moveContentsBetweenLibraries,
  setLastAddedContentId: (id) => {
    useContentUiStore.getState().setLastAddedContentId(id);
  },
  clearLastAddedContentId: () => {
    useContentUiStore.getState().clearLastAddedContentId();
  },
  getSortedContents: () => {
    const contents = useAppStore.getState().contents;
    return [...contents].sort((a, b) => {
      if (a.is_starred && !b.is_starred) return -1;
      if (!a.is_starred && b.is_starred) return 1;
      return a.position - b.position || a.id - b.id;
    });
  },
};

const libraryStoreActions: Omit<LibraryStoreShape, "libraries" | "selectedLibraryId"> = {
  setLibraries: (libraries) => {
    useAppStore.getState().setLibraries(libraries);
  },
  createLibrary: (library) => {
    useAppStore.getState().createLibrary(library);
  },
  updateLibrary: (id, updates) => {
    useAppStore.getState().updateLibrary(id, updates);
  },
  removeLibrary: (id) => {
    useAppStore.getState().deleteLibrary(id);
  },
  reorderLibraries: (libraries) => {
    useAppStore.getState().setLibraries(libraries);
  },
  setSelectedLibraryId: (id) => {
    useAppStore.getState().setSelectedLibraryId(id);
  },
  getSelectedLibrary: () => {
    const appState = useAppStore.getState();
    return appState.libraries.find((library) => library.id === appState.selectedLibraryId) ?? null;
  },
};

const useContentStoreBase = create<ContentStoreShape>()(() => ({
  ...getContentStoreFields(),
  ...contentStoreActions,
}));

const useLibraryStoreBase = create<LibraryStoreShape>()(() => ({
  ...getLibraryStoreFields(),
  ...libraryStoreActions,
}));

const originalContentStoreSetState = useContentStoreBase.setState.bind(useContentStoreBase);
const originalLibraryStoreSetState = useLibraryStoreBase.setState.bind(useLibraryStoreBase);

function syncContentStoreFields(): void {
  originalContentStoreSetState(getContentStoreFields());
}

function syncLibraryStoreFields(): void {
  originalLibraryStoreSetState(getLibraryStoreFields());
}

function applyContentStorePartial(partial: Partial<ContentStoreShape>): void {
  if (partial.contents !== undefined) {
    useAppStore.getState().setContents(partial.contents);
  }
  if (partial.selectedContentId !== undefined) {
    useAppStore.getState().setSelectedContentId(partial.selectedContentId);
  }
  if (partial.hoveredContentId !== undefined) {
    useContentUiStore.getState().setHoveredContentId(partial.hoveredContentId);
  }
  if (partial.dragState !== undefined) {
    useContentUiStore.getState().setDragState(partial.dragState);
  }
  if (partial.lastAddedContentId !== undefined) {
    useContentUiStore.getState().setLastAddedContentId(partial.lastAddedContentId);
  }
}

function applyLibraryStorePartial(partial: Partial<LibraryStoreShape>): void {
  if (partial.libraries !== undefined) {
    useAppStore.getState().setLibraries(partial.libraries);
  }
  if (partial.selectedLibraryId !== undefined) {
    useAppStore.getState().setSelectedLibraryId(partial.selectedLibraryId);
  }
}

useAppStore.subscribe((state, previousState) => {
  if (
    state.contents !== previousState.contents ||
    state.selectedContentId !== previousState.selectedContentId
  ) {
    syncContentStoreFields();
  }

  if (
    state.libraries !== previousState.libraries ||
    state.selectedLibraryId !== previousState.selectedLibraryId
  ) {
    syncLibraryStoreFields();
  }
});

useContentUiStore.subscribe((state, previousState) => {
  if (
    state.hoveredContentId !== previousState.hoveredContentId ||
    state.dragState !== previousState.dragState ||
    state.lastAddedContentId !== previousState.lastAddedContentId
  ) {
    syncContentStoreFields();
  }
});

type ContentStoreSetState =
  | Partial<ContentStoreShape>
  | ((state: ContentStoreShape) => Partial<ContentStoreShape>);

type LibraryStoreSetState =
  | Partial<LibraryStoreShape>
  | ((state: LibraryStoreShape) => Partial<LibraryStoreShape>);

useContentStoreBase.setState = (partial: ContentStoreSetState, replace?: boolean): void => {
  const resolvedPartial =
    typeof partial === "function" ? partial(useContentStoreBase.getState()) : partial;

  applyContentStorePartial(resolvedPartial);

  if (replace) {
    originalContentStoreSetState(
      {
        ...contentStoreActions,
        ...getContentStoreFields(),
      },
      true,
    );
    return;
  }

  syncContentStoreFields();
};

useLibraryStoreBase.setState = (partial: LibraryStoreSetState, replace?: boolean): void => {
  const resolvedPartial =
    typeof partial === "function" ? partial(useLibraryStoreBase.getState()) : partial;

  applyLibraryStorePartial(resolvedPartial);

  if (replace) {
    originalLibraryStoreSetState(
      {
        ...libraryStoreActions,
        ...getLibraryStoreFields(),
      },
      true,
    );
    return;
  }

  syncLibraryStoreFields();
};

export const useContentStore = useContentStoreBase;
export const useLibraryStore = useLibraryStoreBase;
