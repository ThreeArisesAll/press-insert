/**
 * useContentStore — Content state management
 *
 * Architecture overview:
 * - useAppStore          → content/selection persistence, CRUD actions
 * - useContentUiStore    → ephemeral UI state (hover, drag, last-added)
 * - useContentStore      → thin proxy: selectors over AppStore, UI store
 *                           exposed directly for fine-grained subscriptions
 *
 * ┌─────────────────────────────────────────────────────────────┐
 * │  Fine-grained selectors (no full-state re-renders)         │
 * │                                                             │
 * │  useAppStore(s => s.contents)          ← content array      │
 * │  useAppStore(s => s.selectedContentId) ← selection          │
 * │  useContentUiStore(s => s.hoveredId)    ← hover             │
 * │  useContentUiStore(s => s.dragState)    ← drag loading/err  │
 * │                                                             │
 * │  Only these need moveContentBetweenLibraries:               │
 * │    useAppStore  → contents (setContents, setSelectedContentId)│
 * │    useContentUiStore → dragState                            │
 * └─────────────────────────────────────────────────────────────┘
 */

import { create } from 'zustand';
import { useRef, useEffect } from 'react';
import { moveContentToLibrary } from '../api/tauri';
import { useAppStore } from './useAppStore';
import type { Content, Library } from '../types';

// ─── 1. UI State Store (exported directly — no proxy overhead) ─────────────────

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

const DEFAULT_DRAG_STATE: DragState = { isLoading: false, errorMessage: null };

export const useContentUiStore = create<ContentUiState>()((set) => ({
  hoveredContentId: null,
  dragState: DEFAULT_DRAG_STATE,
  lastAddedContentId: null,
  setHoveredContentId: (id) => set({ hoveredContentId: id }),
  setDragState: (state) => set({ dragState: state }),
  clearDragState: () => set({ dragState: DEFAULT_DRAG_STATE }),
  setLastAddedContentId: (id) => set({ lastAddedContentId: id }),
  clearLastAddedContentId: () => set({ lastAddedContentId: null }),
}));

// Fine-grained UI selectors — subscribe only to the field you need
export const useHoveredContentId = () =>
  useContentUiStore((s) => s.hoveredContentId);

export const useDragState = () => useContentUiStore((s) => s.dragState);

export const useLastAddedContentId = () =>
  useContentUiStore((s) => s.lastAddedContentId);

// ─── 2. moveContentBetweenLibraries (standalone utility) ────────────────────

const inFlightMoveContentIds = new Set<number>();

export async function moveContentBetweenLibraries(
  contentId: number,
  toLibraryId: number
): Promise<void> {
  if (inFlightMoveContentIds.has(contentId)) {
    useContentUiStore.getState().setDragState({
      isLoading: false,
      errorMessage: 'Move operation is already in progress',
    });
    return;
  }

  const appState = useAppStore.getState();
  const contentToMove = appState.contents.find((c) => c.id === contentId);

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

  const originalContent: Content = { ...contentToMove };
  const originalSelectedContentId = appState.selectedContentId;
  inFlightMoveContentIds.add(contentId);

  // Optimistic update
  const optimistic = appState.contents
    .filter((c) => c.id !== contentId || c.library_id !== fromLibraryId)
    .concat({ ...originalContent, library_id: toLibraryId });

  useAppStore.getState().setContents(optimistic);
  useContentUiStore.getState().setDragState({ isLoading: true, errorMessage: null });

  try {
    const movedContent = await moveContentToLibrary(contentId, toLibraryId);
    const final = useAppStore.getState().contents.map((c) =>
      c.id === contentId ? movedContent : c
    );
    useAppStore.getState().setContents(final);
    useAppStore.getState().setSelectedContentId(
      originalSelectedContentId === contentId ? movedContent.id : originalSelectedContentId
    );
    useContentUiStore.getState().clearDragState();
  } catch (error) {
    console.error('Failed to move content between libraries:', error);
    const errorMessage = error instanceof Error ? error.message : 'Failed to move content';
    const rolledBack = useAppStore.getState().contents
      .filter((c) => c.id !== contentId || c.library_id !== toLibraryId)
      .concat(originalContent);
    useAppStore.getState().setContents(rolledBack);
    useAppStore.getState().setSelectedContentId(originalSelectedContentId);
    useContentUiStore.getState().setDragState({ isLoading: false, errorMessage });
  } finally {
    inFlightMoveContentIds.delete(contentId);
  }
}

// ─── 3. useContentStore proxy (backward-compat only) ─────────────────────────

type ContentStore = ReturnType<typeof buildContentStore>;

type ContentStoreShape = {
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
};

function buildContentStore(
  app = useAppStore.getState(),
  ui = useContentUiStore.getState()
): ContentStoreShape {

  return {
    contents: app.contents,
    selectedContentId: app.selectedContentId,
    hoveredContentId: ui.hoveredContentId,
    dragState: ui.dragState,
    lastAddedContentId: ui.lastAddedContentId,
    setContents: (contents) => app.setContents(contents),
    addContent: (content) => app.addContent(content),
    updateContent: (id, updates) => app.updateContent(id, updates),
    removeContent: (id) => app.deleteContent(id),
    removeContentsByLibrary: (libraryId) => {
      const next = app.contents.filter((c) => c.library_id !== libraryId);
      app.setContents(next);
    },
    reorderContents: (contents) => app.setContents(contents),
    setSelectedContentId: (id) => app.setSelectedContentId(id),
    setHoveredContentId: (id) => ui.setHoveredContentId(id),
    clearDragState: () => ui.clearDragState(),
    moveContentBetweenLibraries,
    setLastAddedContentId: (id) => ui.setLastAddedContentId(id),
    clearLastAddedContentId: () => ui.clearLastAddedContentId(),
    getSortedContents: () =>
      [...app.contents].sort((a, b) => {
        if (a.is_starred && !b.is_starred) return -1;
        if (!a.is_starred && b.is_starred) return 1;
        return a.position - b.position;
      }),
  };
}

// Module-level cache for getState() (used by selectedContentSync tests).
let _proxyCache: ContentStore | null = null;

function getProxyState(): ContentStore {
  if (!_proxyCache) _proxyCache = buildContentStore();
  return _proxyCache;
}

/**
 * Create a proxy object whose own property reads always delegate to `source`.
 * The `source` ref is mutated by subscription callbacks; callers reading
 * `proxy.contents` always get the latest value without ever triggering a
 * new object allocation.
 */
function createStoreProxy<T extends object>(source: { current: T }): T {
  return new Proxy<T>({} as T, {
    get(_target, prop) {
      return (source.current as Record<string | symbol, unknown>)[prop];
    },
    has(_target, prop) {
      return prop in source.current;
    },
    ownKeys() {
      return Reflect.ownKeys(source.current);
    },
    getOwnPropertyDescriptor(_target, prop) {
      return Reflect.getOwnPropertyDescriptor(source.current, prop);
    },
  });
}

/**
 * useContentStore — thin proxy over useAppStore + useContentUiStore.
 *
 * Selector path: calls useAppStore/useContentUiStore directly so Zustand
 * applies its own equality check (avoids unnecessary re-renders).
 *
 * No-selector path: creates a stable proxy object whose property reads are
 * forwarded to a mutable ref. The ref is updated via subscription whenever
 * the backing stores change. This avoids:
 *   a) Infinite re-render loops (would happen if we returned a new object
 *      reference on every render).
 *   b) Stale data (getters always read the current ref value).
 */
export const useContentStore: {
  <T>(selector: (state: ContentStore) => T): T;
  (): ContentStore;
  getState(): ContentStore;
  setState(
    partial: Partial<ContentStore> | ((state: ContentStore) => Partial<ContentStore>)
  ): ContentStore;
  subscribe(listener: (state: ContentStore, prev: ContentStore) => void): () => void;
} = Object.assign(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (<T>(selector: ((state: ContentStore) => T) | undefined) => {
    if (selector) {
      // Selector path: Zustand applies equality check → minimal re-renders.
      return useAppStore((s) => selector(buildContentStore(s)));
    }
    // No-selector path: create a stable holder whose property reads always
    // delegate to the mutable ref.  renderHook caches result.current, so returning
    // the same object is safe — callers reading result.current.X get live values.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const ref = useRef<ContentStore>(buildContentStore());
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => {
      const unsubApp = useAppStore.subscribe(() => {
        ref.current = buildContentStore();
      });
      const unsubUi = useContentUiStore.subscribe(() => {
        ref.current = buildContentStore();
      });
      return () => { unsubApp(); unsubUi(); };
    }, []);
    // Object whose getters always read the live ref — no new object is ever
    // returned, so there is no infinite-loop trigger.
    return createStoreProxy(ref);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any,
  {
    getState(): ContentStore {
      return getProxyState();
    },
    setState(
      partial: Partial<ContentStoreShape> | ((s: ContentStoreShape) => Partial<ContentStoreShape>)
    ): ContentStore {
      const resolved =
        typeof partial === 'function'
          ? partial(buildContentStore())
          : partial;
      const app = useAppStore.getState();
      const ui = useContentUiStore.getState();
      if (resolved.contents !== undefined) app.setContents(resolved.contents);
      if (resolved.selectedContentId !== undefined)
        app.setSelectedContentId(resolved.selectedContentId);
      if (resolved.hoveredContentId !== undefined)
        ui.setHoveredContentId(resolved.hoveredContentId);
      if (resolved.dragState !== undefined) ui.setDragState(resolved.dragState);
      if (resolved.lastAddedContentId !== undefined)
        ui.setLastAddedContentId(resolved.lastAddedContentId);
      // Rebuild and cache so getState() returns an up-to-date object reference
      _proxyCache = buildContentStore();
      return _proxyCache;
    },
    subscribe(listener: (state: ContentStoreShape, prev: ContentStoreShape) => void) {
      let prev = buildContentStore();
      return useAppStore.subscribe(() => {
        const next = buildContentStore();
        listener(next, prev);
        prev = next;
      });
    },
  }
);

// ─── 4. useLibraryStore proxy (backward-compat only) ─────────────────────────

type LibraryStoreShape = {
  libraries: Library[];
  selectedLibraryId: number | null;
  setLibraries: (libraries: Library[]) => void;
  addLibrary: (library: Library) => void;
  updateLibrary: (id: number, updates: Partial<Library>) => void;
  removeLibrary: (id: number) => void;
  reorderLibraries: (libraries: Library[]) => void;
  setSelectedLibraryId: (id: number | null) => void;
  getSelectedLibrary: () => Library | null;
};

function buildLibraryStore(
  app = useAppStore.getState()
): LibraryStoreShape {
  return {
    libraries: app.libraries,
    selectedLibraryId: app.selectedLibraryId,
    setLibraries: app.setLibraries,
    addLibrary: app.addLibrary,
    updateLibrary: app.updateLibrary,
    removeLibrary: app.deleteLibrary,
    reorderLibraries: app.setLibraries,
    setSelectedLibraryId: app.setSelectedLibraryId,
    getSelectedLibrary: () =>
      app.libraries.find((l) => l.id === app.selectedLibraryId) ?? null,
  };
}

export const useLibraryStore: {
  <T>(selector: (state: LibraryStoreShape) => T): T;
  (): LibraryStoreShape;
  getState(): LibraryStoreShape;
  setState(
    partial: Partial<LibraryStoreShape> | ((state: LibraryStoreShape) => Partial<LibraryStoreShape>)
  ): void;
  subscribe(listener: (state: LibraryStoreShape, prev: LibraryStoreShape) => void): () => void;
} = Object.assign(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (<T>(selector: ((state: LibraryStoreShape) => T) | undefined) => {
    if (selector) return useAppStore((s) => selector(buildLibraryStore(s)));
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const ref = useRef<LibraryStoreShape>(buildLibraryStore());
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useEffect(() => {
      const unsub = useAppStore.subscribe(
        () => { ref.current = buildLibraryStore(); }
      );
      return unsub;
    }, []);
    return createStoreProxy(ref);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any,
  {
    getState: () => buildLibraryStore(),
    setState: (partial: Partial<LibraryStoreShape> | ((s: LibraryStoreShape) => Partial<LibraryStoreShape>)) => {
      const resolved =
        typeof partial === 'function'
          ? partial(buildLibraryStore())
          : partial;
      const app = useAppStore.getState();
      if (resolved.libraries !== undefined) app.setLibraries(resolved.libraries);
      if (resolved.selectedLibraryId !== undefined)
        app.setSelectedLibraryId(resolved.selectedLibraryId);
    },
    subscribe: (listener: (state: LibraryStoreShape, prev: LibraryStoreShape) => void) => {
      let prev = buildLibraryStore();
      return useAppStore.subscribe(() => {
        const next = buildLibraryStore();
        listener(next, prev);
        prev = next;
      });
    },
  }
);
