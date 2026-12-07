/**
 * UI preferences state slice.
 *
 * Owns user-configurable visual and behavioral preferences. These are all
 * persisted so a returning user keeps their setup (theme, sort order, window
 * behavior, etc.). `windowBehavior` writes through to a Tauri command when
 * the runtime is available, with a sequence guard to keep the latest value
 * in case overlapping requests fail out of order.
 */

import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { setSetting, setWindowBehavior } from "../api";
import type { ThemeMode, WindowBehavior } from "../types";
import type { SortMode, SortDirection } from "../utils/contentReorder";
import { UI_LAYOUT_MODE_SETTING_KEY, type UiLayoutMode, parseUiLayoutMode } from "../utils/layoutMode";

const UI_STORAGE_KEY = "press-insert-ui-storage";
const DEFAULT_THEME_MODE: ThemeMode = "system";
let windowBehaviorApplyRequestSeq = 0;
let layoutModeWriteSeq = 0;

export function getLayoutModeWriteSeq(): number {
  return layoutModeWriteSeq;
}

export function isThemeMode(value: unknown): value is ThemeMode {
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
    const raw = window.localStorage.getItem(UI_STORAGE_KEY);
    if (raw) {
      const storedTheme = (JSON.parse(raw) as { state?: { theme?: unknown } })?.state?.theme;
      if (isThemeMode(storedTheme)) return storedTheme;
    }
    return DEFAULT_THEME_MODE;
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

export interface UiPreferencesStoreState {
  theme: ThemeMode;
  layoutMode: UiLayoutMode;
  windowBehavior: WindowBehavior;
  // ponytail: name kept from the old "auto-space" toggle; now gates the custom
  // multiTokenSeparator below (on → join parts with it, off → direct concat).
  autoAppendMultiTokenSpace: boolean;
  multiTokenSeparator: string;
  // ponytail: suffix appended once to the last text block in a multi-token
  // insert (e.g. "。" / ". "). Empty string means no suffix.
  multiTokenSentenceEnd: string;
  contentItemTooltipEnabled: boolean;
  soundEnabled: boolean;
  quickSettingsBarVisible: boolean;
  contentSortMode: SortMode;
  contentSortDirection: SortDirection;

  setTheme: (theme: ThemeMode) => void;
  setLayoutMode: (mode: UiLayoutMode) => void;
  setWindowBehavior: (behavior: WindowBehavior) => void;
  setAutoAppendMultiTokenSpace: (enabled: boolean) => void;
  setMultiTokenSeparator: (separator: string) => void;
  setMultiTokenSentenceEnd: (sentenceEnd: string) => void;
  setContentItemTooltipEnabled: (enabled: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setQuickSettingsBarVisible: (visible: boolean) => void;
  setContentSortMode: (mode: SortMode) => void;
  setContentSortDirection: (direction: SortDirection) => void;
}

export const useUiPreferencesStore = create<UiPreferencesStoreState>()(
  persist(
    (set, get) => ({
      theme: "system",
      layoutMode: "single",
      windowBehavior: "normal",
      autoAppendMultiTokenSpace: true,
      multiTokenSeparator: " ",
      multiTokenSentenceEnd: "",
      contentItemTooltipEnabled: false,
      soundEnabled: true,
      quickSettingsBarVisible: true,
      contentSortMode: "manual" as SortMode,
      contentSortDirection: "asc" as SortDirection,

      setTheme: (theme) => set({ theme }),

      setLayoutMode: (mode) => {
        const normalized = parseUiLayoutMode(mode);
        layoutModeWriteSeq += 1;
        set({ layoutMode: normalized });
        void Promise.resolve(setSetting(UI_LAYOUT_MODE_SETTING_KEY, normalized)).catch((error) => {
          console.error("[useUiPreferencesStore] Failed to persist ui_layout_mode:", error);
        });
      },

      setWindowBehavior: async (windowBehavior) => {
        const previousWindowBehavior = get().windowBehavior;
        const requestSeq = ++windowBehaviorApplyRequestSeq;
        set({ windowBehavior });
        try {
          await setWindowBehavior(windowBehavior);
        } catch (error) {
          if (requestSeq !== windowBehaviorApplyRequestSeq) {
            return;
          }
          console.error("[useUiPreferencesStore] Failed to apply window behavior:", error);
          set({ windowBehavior: previousWindowBehavior });
        }
      },

      setAutoAppendMultiTokenSpace: (autoAppendMultiTokenSpace) => set({ autoAppendMultiTokenSpace }),
      setMultiTokenSeparator: (multiTokenSeparator) => set({ multiTokenSeparator }),
      setMultiTokenSentenceEnd: (multiTokenSentenceEnd) => set({ multiTokenSentenceEnd }),
      setContentItemTooltipEnabled: (contentItemTooltipEnabled) => set({ contentItemTooltipEnabled }),
      setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
      setQuickSettingsBarVisible: (quickSettingsBarVisible) => set({ quickSettingsBarVisible }),
      setContentSortMode: (contentSortMode) => set({ contentSortMode }),
      setContentSortDirection: (contentSortDirection) => set({ contentSortDirection }),
    }),
    {
      name: UI_STORAGE_KEY,
      // ponytail: no partialize — every field persists; add one if a transient field lands here
    },
  ),
);

export const useTheme = () => useUiPreferencesStore((state) => state.theme);
export const useLayoutMode = () => useUiPreferencesStore((state) => state.layoutMode);
export const useWindowBehavior = () => useUiPreferencesStore((state) => state.windowBehavior);
export const useAutoAppendMultiTokenSpace = () => useUiPreferencesStore((state) => state.autoAppendMultiTokenSpace);
export const useMultiTokenSeparator = () => useUiPreferencesStore((state) => state.multiTokenSeparator);
export const useMultiTokenSentenceEnd = () => useUiPreferencesStore((state) => state.multiTokenSentenceEnd);
/** Effective separator used when joining multi-token text parts ("" when disabled). */
export function getEffectiveMultiTokenSeparator(): string {
  const { autoAppendMultiTokenSpace, multiTokenSeparator } = useUiPreferencesStore.getState();
  return autoAppendMultiTokenSpace ? multiTokenSeparator : "";
}
/** Effective sentence-end suffix appended to the last text block ("" when disabled). */
export function getEffectiveMultiTokenSentenceEnd(): string {
  const { autoAppendMultiTokenSpace, multiTokenSentenceEnd } = useUiPreferencesStore.getState();
  return autoAppendMultiTokenSpace ? multiTokenSentenceEnd : "";
}
export const useContentItemTooltipEnabled = () => useUiPreferencesStore((state) => state.contentItemTooltipEnabled);
export const useSoundEnabled = () => useUiPreferencesStore((state) => state.soundEnabled);
export const useQuickSettingsBarVisible = () => useUiPreferencesStore((state) => state.quickSettingsBarVisible);
export const useContentSortMode = () => useUiPreferencesStore((state) => state.contentSortMode);
export const useContentSortDirection = () => useUiPreferencesStore((state) => state.contentSortDirection);

export const useUIActions = () =>
  useUiPreferencesStore(
    useShallow((state) => ({
      setTheme: state.setTheme,
      setLayoutMode: state.setLayoutMode,
      setWindowBehavior: state.setWindowBehavior,
      setAutoAppendMultiTokenSpace: state.setAutoAppendMultiTokenSpace,
      setMultiTokenSeparator: state.setMultiTokenSeparator,
      setMultiTokenSentenceEnd: state.setMultiTokenSentenceEnd,
      setContentItemTooltipEnabled: state.setContentItemTooltipEnabled,
      setSoundEnabled: state.setSoundEnabled,
      setQuickSettingsBarVisible: state.setQuickSettingsBarVisible,
      setContentSortMode: state.setContentSortMode,
      setContentSortDirection: state.setContentSortDirection,
    })),
  );

/**
 * Keep the document theme class in sync with the active theme preference.
 *
 * Handles three sources of change:
 *   1. In-window store updates (user toggles theme in settings).
 *   2. System theme changes when the active mode is "system".
 *   3. Storage events from other windows/tabs (e.g. the capsule window).
 */
export function useThemeSync(): void {
  const theme = useTheme();
  const { setTheme } = useUIActions();

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    if (theme !== "system") return;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => applyThemeToDocument("system");
    mediaQuery.addEventListener("change", handler);
    return () => mediaQuery.removeEventListener("change", handler);
  }, [theme]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== UI_STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as { state?: { theme?: unknown } };
        const storedTheme = parsed?.state?.theme;
        const currentTheme = useUiPreferencesStore.getState().theme;
        if (isThemeMode(storedTheme) && storedTheme !== currentTheme) {
          setTheme(storedTheme);
        }
      } catch {
        // ignore malformed storage values
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [setTheme]);
}
