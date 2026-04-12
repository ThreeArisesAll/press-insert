import { create } from 'zustand';
import type { Library } from '../types';
import { useAppStore } from './useAppStore';

interface LibraryStore {
  libraries: Library[];
  selectedLibraryId: number | null;
  setLibraries: (libraries: Library[]) => void;
  addLibrary: (library: Library) => void;
  updateLibrary: (id: number, updates: Partial<Library>) => void;
  removeLibrary: (id: number) => void;
  reorderLibraries: (libraries: Library[]) => void;
  setSelectedLibraryId: (id: number | null) => void;
  getSelectedLibrary: () => Library | null;
}

function createLibraryStoreState(): LibraryStore {
  const appState = useAppStore.getState();

  return {
    libraries: appState.libraries,
    selectedLibraryId: appState.selectedLibraryId,
    setLibraries: (libraries) => {
      useAppStore.getState().setLibraries(libraries);
    },
    addLibrary: (library) => {
      useAppStore.getState().addLibrary(library);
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
      const currentAppState = useAppStore.getState();
      return currentAppState.libraries.find((library) => library.id === currentAppState.selectedLibraryId) ?? null;
    },
  };
}

const useLibraryStoreBase = create<LibraryStore>(() => createLibraryStoreState());
const setLibraryStoreState = useLibraryStoreBase.setState.bind(useLibraryStoreBase);

function syncLibraryStoreState(): void {
  setLibraryStoreState(createLibraryStoreState());
}

function applyLibraryStorePartial(partial: Partial<LibraryStore>): void {
  const appState = useAppStore.getState();

  if (partial.libraries !== undefined) {
    appState.setLibraries(partial.libraries);
  }

  if (partial.selectedLibraryId !== undefined) {
    appState.setSelectedLibraryId(partial.selectedLibraryId);
  }
}

useAppStore.subscribe((state, previousState) => {
  if (
    state.libraries !== previousState.libraries ||
    state.selectedLibraryId !== previousState.selectedLibraryId
  ) {
    syncLibraryStoreState();
  }
});

type LibraryStoreSetState =
  | Partial<LibraryStore>
  | ((state: LibraryStore) => Partial<LibraryStore>);

const originalLibraryStoreSetState = useLibraryStoreBase.setState.bind(useLibraryStoreBase);

useLibraryStoreBase.setState = (partial: LibraryStoreSetState, replace?: boolean): void => {
  const resolvedPartial = typeof partial === 'function' ? partial(useLibraryStoreBase.getState()) : partial;

  if (replace) {
    originalLibraryStoreSetState({ ...createLibraryStoreState(), ...resolvedPartial }, true);
    applyLibraryStorePartial(resolvedPartial);
    syncLibraryStoreState();
    return;
  }

  applyLibraryStorePartial(resolvedPartial);
  syncLibraryStoreState();
};

export const useLibraryStore = useLibraryStoreBase;
