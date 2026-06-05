/**
 * @deprecated useAppStore is the legacy god-store facade. New code should
 * import the domain-specific stores directly:
 *   - useLibraryStore (libraries, selectedLibraryId)
 *   - useContentDataStore (contents, selectedContentId, focusContentId)
 *   - useUiPreferencesStore (theme, windowBehavior, sort, toggles)
 *   - useInputModeStore (inputMode, inputBuffer, isLocateMode)
 *   - useLicenseStore (license, isPro)
 *
 * The facade preserves the original surface (AppStore interface) so existing
 * callers keep working during the gradual 6-month migration. The five new
 * stores are the authoritative source; this file re-exposes them under the
 * legacy shape and fans `setState` updates out to the right slice. New
 * consumers should not be added.
 */

import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { shallow } from "zustand/shallow";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import type { Content, Library, License, ThemeMode, WindowBehavior, InputMode } from "../types";
import type { SortMode, SortDirection } from "../utils/contentReorder";
import { useLibraryStore } from "./useLibraryStore";
import { useContentDataStore } from "./useContentDataStore";
import { useUiPreferencesStore } from "./useUiPreferencesStore";
import { useInputModeStore } from "./useInputModeStore";
import { useLicenseStore } from "./useLicenseStore";
import {
  resolveEffectiveTheme,
  applyThemeToDocument,
  getPersistedTheme,
  initializeThemeFromStore,
} from "./useUiPreferencesStore";

// ============================================================================
// Legacy Theme Re-exports (re-exported for backward compatibility)
// ============================================================================

export { resolveEffectiveTheme, applyThemeToDocument, getPersistedTheme, initializeThemeFromStore };
export { shallow };

// ============================================================================
// Legacy AppStore Interface
// ============================================================================

export interface AppStore {
  // Library State
  libraries: Library[];
  selectedLibraryId: number | null;

  // Content State
  contents: Content[];
  selectedContentId: number | null;
  focusContentId: number | null;

  // UI State
  theme: ThemeMode;
  windowBehavior: WindowBehavior;
  autoAppendComboSpace: boolean;
  contentItemTooltipEnabled: boolean;
  soundEnabled: boolean;
  contentSortMode: SortMode;
  contentSortDirection: SortDirection;

  // Input State
  inputMode: InputMode;
  inputBuffer: string;
  isLocateMode: boolean;

  // License State
  license: License | null;
  isPro: boolean;

  // Library Actions
  setLibraries: (libraries: Library[]) => void;
  createLibrary: (library: Library) => void;
  updateLibrary: (id: number, updates: Partial<Omit<Library, "id" | "created_at">>) => void;
  /**
   * Cross-cutting: removes the library AND cascades to the contents list,
   * clearing the selected content if it belonged to the deleted library.
   */
  deleteLibrary: (id: number) => void;
  setSelectedLibraryId: (id: number | null) => void;

  // Content Actions
  setContents: (contents: Content[]) => void;
  createContent: (content: Content) => void;
  updateContent: (id: number, updates: Partial<Omit<Content, "id" | "created_at">>) => void;
  deleteContent: (id: number) => void;
  setSelectedContentId: (id: number | null) => void;
  setFocusContentId: (id: number | null) => void;

  // UI Actions
  setTheme: (theme: ThemeMode) => void;
  setWindowBehavior: (behavior: WindowBehavior) => void;
  setAutoAppendComboSpace: (enabled: boolean) => void;
  setContentItemTooltipEnabled: (enabled: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setContentSortMode: (mode: SortMode) => void;
  setContentSortDirection: (direction: SortDirection) => void;

  // Input Actions
  setInputMode: (mode: InputMode) => void;
  setInputBuffer: (buffer: string) => void;
  appendInputBuffer: (char: string) => void;
  backspaceInputBuffer: () => void;
  clearInputBuffer: () => void;
  setIsLocateMode: (mode: boolean) => void;

  // License Actions
  setLicense: (license: License | null) => void;
  setIsPro: (isPro: boolean) => void;
  refreshLicenseLifecycle: () => Promise<void>;
  activateLicense: (licenseKey: string) => Promise<import("../types").ActivationResult>;

  // Utility Methods
  resetInputState: () => void;
  getSelectedLibrary: () => Library | undefined;
}

// ============================================================================
// Library View Data (projection helpers, kept for compatibility)
// ============================================================================

export interface LibraryListDataItem {
  id: string;
  name: string;
  contentCount: number;
  isClipboardHistory: boolean;
}

export interface AppLibraryViewData {
  contentCountByLibrary: Map<number, number>;
  currentContents: Content[];
  customLibraryCount: number;
  libraryById: Map<number, Library>;
  libraryListData: LibraryListDataItem[];
}

export function getContentsByLibraryId(contents: Content[], libraryId: number | null): Content[] {
  if (libraryId === null) {
    return [];
  }
  const scopedContents: Content[] = [];
  for (const content of contents) {
    if (content.library_id === libraryId) {
      scopedContents.push(content);
    }
  }
  return scopedContents;
}

export function buildAppLibraryViewData(
  libraries: Library[],
  contents: Content[],
  selectedLibraryId: number | null,
): AppLibraryViewData {
  const contentCountByLibrary = new Map<number, number>();
  const currentContents: Content[] = [];

  for (const content of contents) {
    contentCountByLibrary.set(content.library_id, (contentCountByLibrary.get(content.library_id) ?? 0) + 1);
    if (content.library_id === selectedLibraryId) {
      currentContents.push(content);
    }
  }

  const libraryById = new Map<number, Library>();
  const libraryListData: LibraryListDataItem[] = [];
  let customLibraryCount = 0;

  const sortedLibraries = [...libraries].sort((a, b) => a.position - b.position);

  for (const library of sortedLibraries) {
    libraryById.set(library.id, library);
    if (library.library_type === "custom") {
      customLibraryCount += 1;
    }
    libraryListData.push({
      id: library.id.toString(),
      name: library.name,
      contentCount: contentCountByLibrary.get(library.id) ?? 0,
      isClipboardHistory: library.library_type === "clipboard",
    });
  }

  return { contentCountByLibrary, currentContents, customLibraryCount, libraryById, libraryListData };
}

// ============================================================================
// Facade Implementation
// ============================================================================

/**
 * Read merged state from the 5 underlying stores. Called on every getState()
 * and after every sync.
 */
function readMergedState(): AppStore {
  const lib = useLibraryStore.getState();
  const data = useContentDataStore.getState();
  const ui = useUiPreferencesStore.getState();
  const input = useInputModeStore.getState();
  const lic = useLicenseStore.getState();

  return {
    // Library
    libraries: lib.libraries,
    selectedLibraryId: lib.selectedLibraryId,
    // Content
    contents: data.contents,
    selectedContentId: data.selectedContentId,
    focusContentId: data.focusContentId,
    // UI
    theme: ui.theme,
    windowBehavior: ui.windowBehavior,
    autoAppendComboSpace: ui.autoAppendComboSpace,
    contentItemTooltipEnabled: ui.contentItemTooltipEnabled,
    soundEnabled: ui.soundEnabled,
    contentSortMode: ui.contentSortMode,
    contentSortDirection: ui.contentSortDirection,
    // Input
    inputMode: input.inputMode,
    inputBuffer: input.inputBuffer,
    isLocateMode: input.isLocateMode,
    // License
    license: lic.license,
    isPro: lic.isPro,

    // Actions (looked up by reference; stable across renders)
    setLibraries: lib.setLibraries,
    createLibrary: lib.createLibrary,
    updateLibrary: lib.updateLibrary,
    deleteLibrary: facadeDeleteLibrary,
    setSelectedLibraryId: lib.setSelectedLibraryId,

    setContents: data.setContents,
    createContent: data.createContent,
    updateContent: data.updateContent,
    deleteContent: data.deleteContent,
    setSelectedContentId: data.setSelectedContentId,
    setFocusContentId: data.setFocusContentId,

    setTheme: ui.setTheme,
    setWindowBehavior: ui.setWindowBehavior,
    setAutoAppendComboSpace: ui.setAutoAppendComboSpace,
    setContentItemTooltipEnabled: ui.setContentItemTooltipEnabled,
    setSoundEnabled: ui.setSoundEnabled,
    setContentSortMode: ui.setContentSortMode,
    setContentSortDirection: ui.setContentSortDirection,

    setInputMode: input.setInputMode,
    setInputBuffer: input.setInputBuffer,
    appendInputBuffer: input.appendInputBuffer,
    backspaceInputBuffer: input.backspaceInputBuffer,
    clearInputBuffer: input.clearInputBuffer,
    setIsLocateMode: input.setIsLocateMode,

    setLicense: lic.setLicense,
    setIsPro: lic.setIsPro,
    refreshLicenseLifecycle: lic.refreshLicenseLifecycle,
    activateLicense: lic.activateLicense,

    resetInputState: input.resetInputState,
    getSelectedLibrary: lib.getSelectedLibrary,
  };
}

/**
 * Cross-cutting delete: removes the library AND cascades contents/selection
 * clearing, matching the historical useAppStore.deleteLibrary semantics.
 */
function facadeDeleteLibrary(id: number): void {
  useLibraryStore.getState().deleteLibrary(id);
  useContentDataStore.getState().removeContentsByLibrary(id);
  const data = useContentDataStore.getState();
  if (data.selectedContentId !== null && !data.contents.some((c) => c.id === data.selectedContentId)) {
    useContentDataStore.getState().setSelectedContentId(null);
  }
}

// Field routing for facade.setState(partial, replace?)
const LIBRARY_FIELDS = new Set<keyof AppStore>([
  "libraries",
  "selectedLibraryId",
  "setLibraries",
  "createLibrary",
  "updateLibrary",
  "deleteLibrary",
  "setSelectedLibraryId",
]);
const CONTENT_FIELDS = new Set<keyof AppStore>([
  "contents",
  "selectedContentId",
  "focusContentId",
  "setContents",
  "createContent",
  "updateContent",
  "deleteContent",
  "setSelectedContentId",
  "setFocusContentId",
]);
const UI_FIELDS = new Set<keyof AppStore>([
  "theme",
  "windowBehavior",
  "autoAppendComboSpace",
  "contentItemTooltipEnabled",
  "soundEnabled",
  "contentSortMode",
  "contentSortDirection",
  "setTheme",
  "setWindowBehavior",
  "setAutoAppendComboSpace",
  "setContentItemTooltipEnabled",
  "setSoundEnabled",
  "setContentSortMode",
  "setContentSortDirection",
]);
const INPUT_FIELDS = new Set<keyof AppStore>([
  "inputMode",
  "inputBuffer",
  "isLocateMode",
  "setInputMode",
  "setInputBuffer",
  "appendInputBuffer",
  "backspaceInputBuffer",
  "clearInputBuffer",
  "setIsLocateMode",
  "resetInputState",
]);
const LICENSE_FIELDS = new Set<keyof AppStore>([
  "license",
  "isPro",
  "setLicense",
  "setIsPro",
  "refreshLicenseLifecycle",
  "activateLicense",
]);

function routeFieldsToSlice(partial: Partial<AppStore>): {
  library: Record<string, unknown>;
  contentData: Record<string, unknown>;
  ui: Record<string, unknown>;
  input: Record<string, unknown>;
  license: Record<string, unknown>;
} {
  const out = {
    library: {} as Record<string, unknown>,
    contentData: {} as Record<string, unknown>,
    ui: {} as Record<string, unknown>,
    input: {} as Record<string, unknown>,
    license: {} as Record<string, unknown>,
  };
  for (const key of Object.keys(partial) as (keyof AppStore)[]) {
    const value = (partial as Record<string, unknown>)[key];
    if (LIBRARY_FIELDS.has(key)) out.library[key as string] = value;
    else if (CONTENT_FIELDS.has(key)) out.contentData[key as string] = value;
    else if (UI_FIELDS.has(key)) out.ui[key as string] = value;
    else if (INPUT_FIELDS.has(key)) out.input[key as string] = value;
    else if (LICENSE_FIELDS.has(key)) out.license[key as string] = value;
  }
  return out;
}

// Legacy persist options so `useAppStore.persist.getOptions().partialize` still works
// in tests that assert which fields are persisted.
const LEGACY_PERSIST_OPTIONS = {
  name: "press-insert-storage",
  partialize: (state: AppStore) => ({
    theme: state.theme,
    windowBehavior: state.windowBehavior,
    autoAppendComboSpace: state.autoAppendComboSpace,
    contentItemTooltipEnabled: state.contentItemTooltipEnabled,
    soundEnabled: state.soundEnabled,
    contentSortMode: state.contentSortMode,
    contentSortDirection: state.contentSortDirection,
    license: state.license,
    isPro: state.isPro,
    selectedLibraryId: state.selectedLibraryId,
    ...(isTauriEnvironment() ?
      {}
    : { libraries: state.libraries, contents: state.contents, selectedContentId: state.selectedContentId }),
  }),
} as const;

/**
 * The legacy useAppStore hook. The underlying internal Zustand store is kept
 * in sync with the 5 authoritative stores; React components using
 * `useAppStore((state) => state.x)` re-render when the relevant slice changes.
 */
const internalStore = create<AppStore>()(persist(() => readMergedState(), LEGACY_PERSIST_OPTIONS));

// Save original Zustand methods before we override them. Used by the sync
// subscribers to push merged state into the internal store without re-routing.
const internalSetState = internalStore.setState.bind(internalStore);

export const useAppStore = internalStore as typeof internalStore & {
  getState: () => AppStore;
  setState: (partial: Partial<AppStore> | ((state: AppStore) => Partial<AppStore>), replace?: boolean) => void;
  subscribe: (listener: (state: AppStore, prevState: AppStore) => void) => () => void;
};

(useAppStore as unknown as { getState: () => AppStore }).getState = () => readMergedState();

(
  useAppStore as unknown as {
    setState: (partial: Partial<AppStore> | ((state: AppStore) => Partial<AppStore>), replace?: boolean) => void;
  }
).setState = (partial, replace) => {
  const resolved = typeof partial === "function" ? partial(readMergedState()) : partial;

  // Route to underlying stores. Their subscribe callbacks will sync the
  // internal Zustand state, which triggers React re-renders.
  const routed = routeFieldsToSlice(resolved);
  if (Object.keys(routed.library).length > 0) useLibraryStore.setState(routed.library as never);
  if (Object.keys(routed.contentData).length > 0) useContentDataStore.setState(routed.contentData as never);
  if (Object.keys(routed.ui).length > 0) useUiPreferencesStore.setState(routed.ui as never);
  if (Object.keys(routed.input).length > 0) useInputModeStore.setState(routed.input as never);
  if (Object.keys(routed.license).length > 0) useLicenseStore.setState(routed.license as never);

  // Suppress unused warning for `replace`; original setState still uses it.
  void replace;
};

// Wire React hook subscription path: whenever any underlying store changes,
// push the merged state into the internal Zustand store so subscribers
// (React components calling useAppStore((state) => state.x)) re-evaluate.
function syncInternalState(): void {
  internalSetState(readMergedState(), false);
}

useLibraryStore.subscribe(syncInternalState);
useContentDataStore.subscribe(syncInternalState);
useUiPreferencesStore.subscribe(syncInternalState);
useInputModeStore.subscribe(syncInternalState);
useLicenseStore.subscribe(syncInternalState);

// Seed the internal store so first reads are consistent.
syncInternalState();

// ============================================================================
// Legacy Selector Hooks (re-exported from new stores for backward compatibility)
// ============================================================================

export function useAppLibraryViewData(): AppLibraryViewData {
  const libraries = useLibraryStore((state) => state.libraries);
  const contents = useContentDataStore((state) => state.contents);
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);

  return useMemo(() => {
    return buildAppLibraryViewData(libraries, contents, selectedLibraryId);
  }, [contents, libraries, selectedLibraryId]);
}

// Re-exports for the legacy selector API.
export { useLibraries, useLibraryActions } from "./useLibraryStore";
export { useContents, useContentActions } from "./useContentDataStore";
export {
  useTheme,
  useWindowBehavior,
  useAutoAppendComboSpace,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useContentSortMode,
  useContentSortDirection,
  useUIActions,
} from "./useUiPreferencesStore";
export { useInputMode, useInputBuffer, useIsLocateMode, useInputActions } from "./useInputModeStore";
export { useLicense, useIsPro, useLicenseActions } from "./useLicenseStore";
