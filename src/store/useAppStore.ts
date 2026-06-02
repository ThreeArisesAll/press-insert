/**
 * Press Insert Application State Management
 * Uses Zustand to manage global application state
 */

import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { shallow } from "zustand/shallow";

// Export shallow for other modules to use
export { shallow };
import { invoke } from "@tauri-apps/api/core";
import { licenseApi } from "../api/license";
import { getValidSelectedLibraryId } from "./librarySelectionUtils";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import type {
  Library,
  Content,
  License,
  ActivationResult,
  ThemeMode,
  WindowBehavior,
  InputMode,
  LicenseInfo,
} from "../types";
import type { SortMode } from "../utils/contentReorder";
import type { SortDirection } from "../utils/contentReorder";

// ============================================================================
// Theme Utilities (Single Source of Truth)
// ============================================================================

const APP_STORAGE_KEY = "press-insert-storage";
const LEGACY_THEME_STORAGE_KEY = "press-insert-theme";
const DEFAULT_THEME_MODE: ThemeMode = "system";
let windowBehaviorApplyRequestSeq = 0;

function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

function getSystemTheme(): "light" | "dark" {
  if (typeof window === "undefined" || !window.matchMedia) {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Resolve stored theme mode to an effective render theme.
 */
export function resolveEffectiveTheme(theme: ThemeMode): "light" | "dark" {
  return theme === "system" ? getSystemTheme() : theme;
}

/**
 * Apply theme class to document root.
 */
export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const effectiveTheme = resolveEffectiveTheme(theme);
  root.classList.remove("light", "dark");
  root.classList.add(effectiveTheme);
}

/**
 * Read persisted theme mode from Zustand storage snapshot.
 */
export function getPersistedTheme(): ThemeMode {
  if (typeof window === "undefined" || !window.localStorage) {
    return DEFAULT_THEME_MODE;
  }

  try {
    const raw = window.localStorage.getItem(APP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { state?: { theme?: unknown } };
      const storedTheme = parsed?.state?.theme;
      if (isThemeMode(storedTheme)) return storedTheme;
    }

    const legacyTheme = window.localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    return isThemeMode(legacyTheme) ? legacyTheme : DEFAULT_THEME_MODE;
  } catch {
    return DEFAULT_THEME_MODE;
  }
}

/**
 * Initialize theme before React render to avoid flash of incorrect theme.
 */
export function initializeThemeFromStore(): void {
  applyThemeToDocument(getPersistedTheme());
}

function mapLicenseInfoToStoreLicense(info: LicenseInfo): License {
  return {
    id: 1,
    license_key: info.license_key,
    machine_code: info.machine_code,
    instance_id: info.instance_id,
    activated_at: info.activated_at,
    last_validated_at: info.last_validated_at,
    validation_status: info.validation_status,
    deactivated_at: info.deactivated_at ?? null,
    deactivation_pending_sync: info.deactivation_pending_sync ?? false,
    deactivation_sync_attempts: info.deactivation_sync_attempts ?? 0,
    last_deactivation_sync_error: info.last_deactivation_sync_error ?? null,
    is_active: info.is_active,
  };
}

function normalizeError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) {
    return error;
  }
  if (typeof error === "string" && error.trim()) {
    return new Error(error);
  }
  return new Error(fallbackMessage);
}

function resolveSelectedContentId(contents: Content[], selectedContentId: number | null): number | null {
  if (selectedContentId === null) {
    return null;
  }

  return contents.some((content) => content.id === selectedContentId) ? selectedContentId : null;
}

function updateCollectionItemWithTimestamp<T extends { id: number; updated_at: number }>(
  items: T[],
  id: number,
  updates: Partial<Omit<T, "id" | "created_at">>,
): T[] {
  const updatedAt = Date.now();
  return items.map((item) => (item.id === id ? { ...item, ...updates, updated_at: updatedAt } : item));
}

function removeContentsByLibraryId(contents: Content[], libraryId: number): Content[] {
  return contents.filter((content) => content.library_id !== libraryId);
}

// ============================================================================
// Store State Interface
// ============================================================================

interface AppStore {
  // ------------------------------------------------------------------------
  // Library State
  // ------------------------------------------------------------------------
  libraries: Library[];
  selectedLibraryId: number | null;

  // ------------------------------------------------------------------------
  // Content State
  // ------------------------------------------------------------------------
  contents: Content[];
  selectedContentId: number | null;
  /** Keyboard focus ID used for Shift+Arrow range extension. Falls back to selectedContentId when null. */
  focusContentId: number | null;

  // ------------------------------------------------------------------------
  // UI State
  // ------------------------------------------------------------------------
  theme: ThemeMode;
  windowBehavior: WindowBehavior;
  autoAppendComboSpace: boolean;
  contentItemTooltipEnabled: boolean;
  soundEnabled: boolean;
  contentSortMode: SortMode;

  contentSortDirection: SortDirection;
  // ------------------------------------------------------------------------
  // Input State
  // ------------------------------------------------------------------------
  inputMode: InputMode;
  inputBuffer: string;
  isLocateMode: boolean;

  // ------------------------------------------------------------------------
  // License State
  // ------------------------------------------------------------------------
  license: License | null;
  isPro: boolean;

  // ------------------------------------------------------------------------
  // Library Actions
  // ------------------------------------------------------------------------
  setLibraries: (libraries: Library[]) => void;
  createLibrary: (library: Library) => void;
  updateLibrary: (id: number, updates: Partial<Omit<Library, "id" | "created_at">>) => void;
  deleteLibrary: (id: number) => void;
  setSelectedLibraryId: (id: number | null) => void;

  // ------------------------------------------------------------------------
  // Content Actions
  // ------------------------------------------------------------------------
  setContents: (contents: Content[]) => void;
  createContent: (content: Content) => void;
  updateContent: (id: number, updates: Partial<Omit<Content, "id" | "created_at">>) => void;
  deleteContent: (id: number) => void;
  setSelectedContentId: (id: number | null) => void;
  setFocusContentId: (id: number | null) => void;

  // ------------------------------------------------------------------------
  // UI Actions
  // ------------------------------------------------------------------------
  setTheme: (theme: ThemeMode) => void;
  setWindowBehavior: (behavior: WindowBehavior) => void;
  setAutoAppendComboSpace: (enabled: boolean) => void;
  setContentItemTooltipEnabled: (enabled: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setContentSortMode: (mode: SortMode) => void;

  setContentSortDirection: (direction: SortDirection) => void;
  // ------------------------------------------------------------------------
  // Input Actions
  // ------------------------------------------------------------------------
  setInputMode: (mode: InputMode) => void;
  setInputBuffer: (buffer: string) => void;
  appendInputBuffer: (char: string) => void;
  backspaceInputBuffer: () => void;
  clearInputBuffer: () => void;
  setIsLocateMode: (mode: boolean) => void;

  // ------------------------------------------------------------------------
  // License Actions
  // ------------------------------------------------------------------------
  setLicense: (license: License | null) => void;
  setIsPro: (isPro: boolean) => void;
  refreshLicenseLifecycle: () => Promise<void>;
  activateLicense: (licenseKey: string) => Promise<ActivationResult>;

  // ------------------------------------------------------------------------
  // Utility Methods
  // ------------------------------------------------------------------------
  resetInputState: () => void;
  getSelectedLibrary: () => Library | undefined;
}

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
// Store Implementation
// ============================================================================

export const useAppStore = create<AppStore>()(
  persist(
    (set, get) => ({
      // ====================================================================
      // Initial State
      // ====================================================================

      // Library state - loaded from database via useDataLoader hook
      libraries: [],
      selectedLibraryId: null,

      // Content state
      contents: [],
      selectedContentId: null,
      focusContentId: null,

      // UI state
      theme: "system",
      windowBehavior: "minimize",
      autoAppendComboSpace: true,
      contentItemTooltipEnabled: false,
      soundEnabled: true,
      contentSortMode: "manual" as SortMode,

      contentSortDirection: "asc" as SortDirection,
      // Input state
      inputMode: "normal",
      inputBuffer: "",
      isLocateMode: false,

      // License state
      license: null,
      isPro: false,

      // ====================================================================
      // Library Actions
      // ====================================================================

      setLibraries: (libraries) =>
        set((state) => {
          const selectedLibraryId = getValidSelectedLibraryId(libraries, state.selectedLibraryId);
          return { libraries, selectedLibraryId };
        }),

      createLibrary: (library) => set((state) => ({ libraries: [...state.libraries, library] })),

      updateLibrary: (id, updates) =>
        set((state) => ({ libraries: updateCollectionItemWithTimestamp(state.libraries, id, updates) })),

      deleteLibrary: (id) =>
        set((state) => {
          const remainingLibraries = state.libraries.filter((lib) => lib.id !== id);
          const nextSelectedLibraryId = getValidSelectedLibraryId(
            remainingLibraries,
            state.selectedLibraryId === id ? null : state.selectedLibraryId,
          );
          const remainingContents = removeContentsByLibraryId(state.contents, id);
          const selectedContentId = resolveSelectedContentId(remainingContents, state.selectedContentId);

          return {
            libraries: remainingLibraries,
            contents: remainingContents,
            selectedLibraryId: nextSelectedLibraryId,
            selectedContentId,
          };
        }),

      setSelectedLibraryId: (id) => set({ selectedLibraryId: id }),

      // ====================================================================
      // Content Actions
      // ====================================================================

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

      // ====================================================================
      // UI Actions
      // ====================================================================

      setTheme: (theme) => set({ theme }),

      setWindowBehavior: async (windowBehavior) => {
        const previousWindowBehavior = get().windowBehavior;
        const requestSeq = ++windowBehaviorApplyRequestSeq;
        set({ windowBehavior });
        // Call Tauri command to apply window behavior
        try {
          // Backend expects { input: { mode: ... } } structure
          await invoke("set_window_behavior", { input: { mode: windowBehavior } });
        } catch (error) {
          if (requestSeq !== windowBehaviorApplyRequestSeq) {
            return;
          }
          console.error("[useAppStore] Failed to apply window behavior:", error);
          // If call fails, restore previous state
          set({ windowBehavior: previousWindowBehavior });
        }
      },

      setAutoAppendComboSpace: (autoAppendComboSpace) => set({ autoAppendComboSpace }),
      setContentItemTooltipEnabled: (contentItemTooltipEnabled) => set({ contentItemTooltipEnabled }),
      setSoundEnabled: (soundEnabled) => set({ soundEnabled }),

      setContentSortMode: (contentSortMode) => set({ contentSortMode }),

      setContentSortDirection: (contentSortDirection) => set({ contentSortDirection }),
      // ====================================================================
      // Input Actions
      // ====================================================================

      setInputMode: (inputMode) => set({ inputMode }),

      setInputBuffer: (inputBuffer) => set({ inputBuffer }),

      appendInputBuffer: (char) => set((state) => ({ inputBuffer: state.inputBuffer + char })),

      backspaceInputBuffer: () => set((state) => ({ inputBuffer: state.inputBuffer.slice(0, -1) })),

      clearInputBuffer: () => set({ inputBuffer: "" }),

      setIsLocateMode: (isLocateMode) => set({ isLocateMode }),

      // ====================================================================
      // License Actions
      // ====================================================================

      setLicense: (license) => set({ license }),

      setIsPro: (isPro) => set({ isPro }),

      refreshLicenseLifecycle: async () => {
        try {
          await licenseApi.validateLicense();
        } catch (error) {
          console.warn("[useAppStore] Failed to validate license during refresh:", error);
        }

        try {
          const info = await licenseApi.getLicenseInfo();
          set({ license: mapLicenseInfoToStoreLicense(info), isPro: info.is_premium });
        } catch (error) {
          const normalizedError = normalizeError(error, "Failed to refresh license info");
          console.error("[useAppStore] Failed to refresh license info:", error);
          set({ license: null, isPro: false });
          throw normalizedError;
        }
      },

      activateLicense: async (licenseKey: string) => {
        try {
          const result = await licenseApi.activateLicense(licenseKey);
          try {
            await get().refreshLicenseLifecycle();
          } catch (refreshError) {
            console.error("[useAppStore] Failed to refresh license after activation:", refreshError);
          }
          return result;
        } catch (error) {
          console.error("[useAppStore] Failed to activate license:", error);
          throw error;
        }
      },

      // ====================================================================
      // Utility Methods
      // ====================================================================

      resetInputState: () => set({ inputMode: "normal", inputBuffer: "" }),

      getSelectedLibrary: () => {
        const state = get();
        return state.libraries.find((lib) => lib.id === state.selectedLibraryId);
      },
    }),
    {
      name: "press-insert-storage",
      // Persist partial state (excluding runtime state and data state)
      // libraries and contents are loaded from database, no need to persist
      partialize: (state) => ({
        theme: state.theme,
        windowBehavior: state.windowBehavior,
        autoAppendComboSpace: state.autoAppendComboSpace,
        contentItemTooltipEnabled: state.contentItemTooltipEnabled,
        soundEnabled: state.soundEnabled,
        contentSortMode: state.contentSortMode,
        contentSortDirection: state.contentSortDirection,
        license: state.license,
        isPro: state.isPro,
        selectedLibraryId: state.selectedLibraryId, // Remember last active library
        ...(isTauriEnvironment() ?
          {}
        : { libraries: state.libraries, contents: state.contents, selectedContentId: state.selectedContentId }),
      }),
    },
  ),
);

// ============================================================================
// Selector Hooks
// ============================================================================

/**
 * Get all libraries
 * Note: Don't use shallow parameter to avoid TypeScript type issues
 * Zustand optimizes internally, only triggers re-render when libraries actually change
 */
export const useLibraries = () => useAppStore((state) => state.libraries);

/**
 * Get all contents of current library
 * Note: Don't use shallow parameter to avoid TypeScript type issues
 */
export const useContents = () => useAppStore((state) => state.contents);

/**
 * Build the library/content projections needed by list-heavy app views in one pass.
 */
export function useAppLibraryViewData(): AppLibraryViewData {
  const libraries = useLibraries();
  const contents = useContents();
  const selectedLibraryId = useAppStore((state) => state.selectedLibraryId);

  return useMemo(() => {
    return buildAppLibraryViewData(libraries, contents, selectedLibraryId);
  }, [contents, libraries, selectedLibraryId]);
}

/**
 * Get theme setting
 */
export const useTheme = () => useAppStore((state) => state.theme);

/**
 * Get window behavior setting
 */
export const useWindowBehavior = () => useAppStore((state) => state.windowBehavior);

/**
 * Get Auto-Space in Combo Insert Mode toggle state
 */
export const useAutoAppendComboSpace = () => useAppStore((state) => state.autoAppendComboSpace);

/**
 * Get content item tooltip toggle state
 */
export const useContentItemTooltipEnabled = () => useAppStore((state) => state.contentItemTooltipEnabled);

/**
 * Get sound effect enabled state
 */
export const useSoundEnabled = () => useAppStore((state) => state.soundEnabled);

/**
 * Get input mode
 */
export const useInputMode = () => useAppStore((state) => state.inputMode);

/**
 * Get input buffer
 */
export const useInputBuffer = () => useAppStore((state) => state.inputBuffer);

/**
 * Get locate mode state
 */
export const useIsLocateMode = () => useAppStore((state) => state.isLocateMode);

/**
 * Get license info
 */
export const useLicense = () => useAppStore((state) => state.license);

/**
 * Get premium status
 */
export const useIsPro = () => useAppStore((state) => state.isPro);

/**
 * Get content sort mode
 */
export const useContentSortDirection = () => useAppStore((state) => state.contentSortDirection);

export const useContentSortMode = () => useAppStore((state) => state.contentSortMode);

// ============================================================================
// Action Hooks
// ============================================================================

/**
 * Library Actions
 */
export const useLibraryActions = () =>
  useAppStore((state) => ({
    setLibraries: state.setLibraries,
    createLibrary: state.createLibrary,
    updateLibrary: state.updateLibrary,
    deleteLibrary: state.deleteLibrary,
    setSelectedLibraryId: state.setSelectedLibraryId,
  }));

/**
 * Content Actions
 */
export const useContentActions = () =>
  useAppStore((state) => ({
    setContents: state.setContents,
    createContent: state.createContent,
    updateContent: state.updateContent,
    deleteContent: state.deleteContent,
    setSelectedContentId: state.setSelectedContentId,
  }));

/**
 * UI Actions
 */
export const useUIActions = () =>
  useAppStore((state) => ({
    setTheme: state.setTheme,
    setWindowBehavior: state.setWindowBehavior,
    setAutoAppendComboSpace: state.setAutoAppendComboSpace,
    setContentItemTooltipEnabled: state.setContentItemTooltipEnabled,
    setSoundEnabled: state.setSoundEnabled,
    setContentSortDirection: state.setContentSortDirection,
    setContentSortMode: state.setContentSortMode,
  }));

/**
 * Input Actions
 */
export const useInputActions = () =>
  useAppStore((state) => ({
    setInputMode: state.setInputMode,
    setInputBuffer: state.setInputBuffer,
    appendInputBuffer: state.appendInputBuffer,
    backspaceInputBuffer: state.backspaceInputBuffer,
    clearInputBuffer: state.clearInputBuffer,
    resetInputState: state.resetInputState,
    setIsLocateMode: state.setIsLocateMode,
  }));

/**
 * License Actions
 */
export const useLicenseActions = () =>
  useAppStore((state) => ({
    setLicense: state.setLicense,
    setIsPro: state.setIsPro,
    refreshLicenseLifecycle: state.refreshLicenseLifecycle,
    activateLicense: state.activateLicense,
  }));
