import { create } from 'zustand';
import { moveContentToLibrary } from '../api/tauri';
import type { Content } from '../types';
import { useAppStore } from './useAppStore';

interface DragState {
  isLoading: boolean;
  errorMessage: string | null;
}

interface ContentStore {
  contents: Content[];
  selectedContentId: number | null;
  hoveredContentId: number | null;
  dragState: DragState;
  lastAddedContentId: number | null;
  setContents: (contents: Content[]) => void;
  addContent: (content: Content) => void;
  updateContent: (id: number, updates: Partial<Content>) => void;
  removeContent: (id: number) => void;
  removeContentsByLibrary: (libraryId: number) => void;
  reorderContents: (contents: Content[]) => void;
  setSelectedContentId: (id: number | null) => void;
  setHoveredContentId: (id: number | null) => void;
  clearDragState: () => void;
  moveContentBetweenLibraries: (contentId: number, toLibraryId: number) => Promise<void>;
  setLastAddedContentId: (id: number | null) => void;
  clearLastAddedContentId: () => void;
  getSortedContents: () => Content[];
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

const DEFAULT_DRAG_STATE: DragState = {
  isLoading: false,
  errorMessage: null,
};

const inFlightMoveContentIds = new Set<number>();

const useContentUiStore = create<ContentUiState>()((set) => ({
  hoveredContentId: null,
  dragState: DEFAULT_DRAG_STATE,
  lastAddedContentId: null,
  setHoveredContentId: (hoveredContentId) => set({ hoveredContentId }),
  setDragState: (dragState) => set({ dragState }),
  clearDragState: () => set({ dragState: DEFAULT_DRAG_STATE }),
  setLastAddedContentId: (lastAddedContentId) => set({ lastAddedContentId }),
  clearLastAddedContentId: () => set({ lastAddedContentId: null }),
}));

function getSortedContents(contents: Content[]): Content[] {
  return [...contents].sort((a, b) => {
    if (a.is_starred && !b.is_starred) return -1;
    if (!a.is_starred && b.is_starred) return 1;
    return a.position - b.position;
  });
}

function createContentStoreState(): ContentStore {
  const appState = useAppStore.getState();
  const uiState = useContentUiStore.getState();

  return {
    contents: appState.contents,
    selectedContentId: appState.selectedContentId,
    hoveredContentId: uiState.hoveredContentId,
    dragState: uiState.dragState,
    lastAddedContentId: uiState.lastAddedContentId,
    setContents: (contents) => {
      useAppStore.getState().setContents(contents);
    },
    addContent: (content) => {
      useAppStore.getState().addContent(content);
    },
    updateContent: (id, updates) => {
      useAppStore.getState().updateContent(id, updates);
    },
    removeContent: (id) => {
      useAppStore.getState().deleteContent(id);
    },
    removeContentsByLibrary: (libraryId) => {
      const currentAppState = useAppStore.getState();
      const nextContents = currentAppState.contents.filter((content) => content.library_id !== libraryId);
      currentAppState.setContents(nextContents);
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
    moveContentBetweenLibraries: async (contentId, toLibraryId) => {
      const currentContentState = createContentStoreState();

      if (currentContentState.dragState.isLoading || inFlightMoveContentIds.has(contentId)) {
        useContentUiStore.getState().setDragState({
          isLoading: false,
          errorMessage: 'Move operation is already in progress',
        });
        return;
      }

      const contentToMove = currentContentState.contents.find((content) => content.id === contentId);
      if (!contentToMove) {
        useContentUiStore.getState().setDragState({
          isLoading: false,
          errorMessage: 'Cannot find content to move',
        });
        return;
      }

      const fromLibraryId = contentToMove.library_id;
      if (fromLibraryId === toLibraryId) {
        useContentUiStore.getState().setDragState({
          isLoading: false,
          errorMessage: 'Cannot move content within the same library',
        });
        return;
      }

      const originalContent = { ...contentToMove };
      const originalSelectedContentId = currentContentState.selectedContentId;
      inFlightMoveContentIds.add(contentId);

      const optimisticContents = currentContentState.contents
        .filter((content) => content.id !== contentId || content.library_id !== fromLibraryId)
        .concat({ ...originalContent, library_id: toLibraryId });

      useAppStore.getState().setContents(optimisticContents);
      useContentUiStore.getState().setDragState(DEFAULT_DRAG_STATE);
      useContentUiStore.getState().setDragState({ isLoading: true, errorMessage: null });

      try {
        const movedContent = await moveContentToLibrary(contentId, toLibraryId);
        const latestContents = useAppStore.getState().contents.map((content) =>
          content.id === contentId ? movedContent : content
        );

        useAppStore.getState().setContents(latestContents);
        useAppStore.getState().setSelectedContentId(
          originalSelectedContentId === contentId ? movedContent.id : originalSelectedContentId
        );
        useContentUiStore.getState().clearDragState();
      } catch (error) {
        console.error('Failed to move content between libraries:', error);
        const errorMessage = error instanceof Error ? error.message : 'Failed to move content';

        const rolledBackContents = useAppStore.getState().contents
          .filter((content) => content.id !== contentId || content.library_id !== toLibraryId)
          .concat(originalContent);

        useAppStore.getState().setContents(rolledBackContents);
        useAppStore.getState().setSelectedContentId(originalSelectedContentId);
        useContentUiStore.getState().setDragState({ isLoading: false, errorMessage });
      } finally {
        inFlightMoveContentIds.delete(contentId);
      }
    },
    setLastAddedContentId: (id) => {
      useContentUiStore.getState().setLastAddedContentId(id);
    },
    clearLastAddedContentId: () => {
      useContentUiStore.getState().clearLastAddedContentId();
    },
    getSortedContents: () => getSortedContents(useAppStore.getState().contents),
  };
}

const useContentStoreBase = create<ContentStore>(() => createContentStoreState());
const setContentStoreState = useContentStoreBase.setState.bind(useContentStoreBase);

function syncContentStoreState(): void {
  setContentStoreState(createContentStoreState());
}

function applyContentStorePartial(partial: Partial<ContentStore>): void {
  const appState = useAppStore.getState();
  const uiState = useContentUiStore.getState();

  if (partial.contents !== undefined) {
    appState.setContents(partial.contents);
  }

  if (partial.selectedContentId !== undefined) {
    appState.setSelectedContentId(partial.selectedContentId);
  }

  if (partial.hoveredContentId !== undefined) {
    uiState.setHoveredContentId(partial.hoveredContentId);
  }

  if (partial.dragState !== undefined) {
    uiState.setDragState(partial.dragState);
  }

  if (partial.lastAddedContentId !== undefined) {
    uiState.setLastAddedContentId(partial.lastAddedContentId);
  }
}

useAppStore.subscribe((state, previousState) => {
  if (
    state.contents !== previousState.contents ||
    state.selectedContentId !== previousState.selectedContentId
  ) {
    syncContentStoreState();
  }
});

useContentUiStore.subscribe((state, previousState) => {
  if (
    state.hoveredContentId !== previousState.hoveredContentId ||
    state.dragState !== previousState.dragState ||
    state.lastAddedContentId !== previousState.lastAddedContentId
  ) {
    syncContentStoreState();
  }
});

type ContentStoreSetState =
  | Partial<ContentStore>
  | ((state: ContentStore) => Partial<ContentStore>);

const originalContentStoreSetState = useContentStoreBase.setState.bind(useContentStoreBase);

useContentStoreBase.setState = (partial: ContentStoreSetState, replace?: boolean): void => {
  const resolvedPartial = typeof partial === 'function' ? partial(useContentStoreBase.getState()) : partial;

  if (replace) {
    originalContentStoreSetState({ ...createContentStoreState(), ...resolvedPartial }, true);
    applyContentStorePartial(resolvedPartial);
    syncContentStoreState();
    return;
  }

  applyContentStorePartial(resolvedPartial);
  syncContentStoreState();
};

export const useContentStore = useContentStoreBase;
