import React, { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "./i18n";
import { NavBar } from "./components/NavBar";
import { LibraryList } from "./components/LibraryList";
import { ContentList } from "./components/ContentList";
import { LicenseManager, NotificationCenter } from "./components";
import { SearchPanel } from "./components/SearchPanel";
import { SortModeSelector } from "./components/ContentList/SortModeSelector";
import { SortDirectionToggle } from "./components/ContentList/SortDirectionToggle";
import { EmptyState } from "./components/EmptyState";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoadingState } from "./components/LoadingState";

import { CreateContentButton } from "./components/CreateContentButton";
import { InputIndicator } from "./components/InputIndicator";
import { ComboIndicator } from "./components/ComboIndicator";
import { useQuickInsert } from "./hooks/useQuickInsert";
import { useComboInsert } from "./hooks/useComboInsert";
import { useAiEngineConfig } from "./hooks/useAiEngineConfig";
import { useAppInitialization } from "./hooks/useAppInitialization";
import { useContentSearch } from "./hooks/useContentSearch";
import { useDataLoader } from "./hooks/useDataLoader";
import { useDesktopSettings } from "./hooks/useDesktopSettings";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { useWindowBehaviorSync } from "./hooks/useWindowBehaviorSync";
import { useQuickInsertKeyHandler } from "./hooks/useQuickInsertKeyHandler";
import { useInsertTimingLog } from "./hooks/useInsertTimingLog";
import { useUserGuidePreference } from "./hooks/useUserGuidePreference";
import { useGlobalAppShortcuts } from "./hooks/useGlobalAppShortcuts";
import { useEscKeyInterceptor } from "./hooks/useEscKeyInterceptor";
import { useTauriEventListener } from "./hooks/useTauriEventListener";
import {
  useAppStore,
  useContentSortMode,
  useContentSortDirection,
  useModalStore,
  useContentStore,
  moveContentsBetweenLibraries,
  useAppLibraryViewData,
  useLibraries,
  useContents,
  useTheme,
  applyThemeToDocument,
  useWindowBehavior,
  useIsPro,
  useNotificationStore,
  useTemplateVariablesStore,
} from "./store";
import {
  clearContentSelectionInStores,
  extendRangeContentInStores,
  selectRangeContentInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from "./store/selectedContentSync";
import { useSelectionStore } from "./store/useSelectionStore";
import {
  createLibrary as createLibraryApi,
  updateLibrary as updateLibraryApi,
  deleteLibrary as deleteLibraryApi,
  reorderLibraries as reorderLibrariesApi,
} from "./api/tauri";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "./utils/contentListLayout";
import { handleDirectInsertTemplateValuesRequest } from "./utils/directInsertTemplateBridge";
import { sortContentsForDisplay } from "./utils/contentReorder";
import { hasTauriEventBridge, isTauriEnvironment } from "./utils/tauriEnvironment";
import { playSound } from "./utils/sound";
import { Library, Content, ThemeMode, WindowBehavior } from "./types";

// Lazy-loaded modal components
function lazyModal<TProps>(
  selectComponent: (module: typeof import("./components/modals")) => React.ComponentType<TProps>,
): React.LazyExoticComponent<React.ComponentType<TProps>> {
  return React.lazy(async () => {
    const module = await import("./components/modals");
    return { default: selectComponent(module) };
  });
}

const LazyCreateLibraryModal = lazyModal((module) => module.CreateLibraryModal);
const LazyRenameLibraryModal = lazyModal((module) => module.RenameLibraryModal);
const LazyDeleteLibraryModal = lazyModal((module) => module.DeleteLibraryModal);
const LazyClearLibraryModal = lazyModal((module) => module.ClearLibraryModal);
const LazyLibraryImportExportWizardModal = lazyModal((module) => module.LibraryImportExportWizardModal);
const LazySettingsCenterModal = lazyModal((module) => module.SettingsCenterModal);
const LazyCreateContentModal = lazyModal((module) => module.CreateContentModal);
const LazyEditContentModal = lazyModal((module) => module.EditContentModal);
const LazyDeleteContentModal = lazyModal((module) => module.DeleteContentModal);
const LazyMoveContentModal = lazyModal((module) => module.MoveContentModal);
const LazyTemplateVariablesModal = lazyModal((module) => module.TemplateVariablesModal);
const LazyFullTextEditorModal = lazyModal((module) => module.FullTextEditorModal);
const LazySearchResultsList = React.lazy(async () => {
  const module = await import("./components/SearchResultsList");
  return { default: module.SearchResultsList };
});
const LazyUserGuideModal = React.lazy(async () => {
  const module = await import("./components/modals/UserGuideModal");
  return { default: module.UserGuideModal };
});

// ============================================================================
// Main App Component
// ============================================================================

/**
 * App Component
 * Press Insert main app entry point - orchestrates features via hooks and
 * delegates UI composition to focused sub-components.
 */
const App = () => {
  const { t } = useI18n();

  // ========================================================================
  // Domain Data
  // ========================================================================

  const libraries = useLibraries();
  const contents = useContents();
  const { contentCountByLibrary, currentContents, customLibraryCount, libraryById, libraryListData } =
    useAppLibraryViewData();
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const moveState = useContentStore((state) => state.moveState);

  // ========================================================================
  // App Store Selectors
  // ========================================================================

  const theme = useTheme();
  const windowBehavior = useWindowBehavior();
  const isPro = useIsPro();
  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);
  const contentItemTooltipEnabled = useAppStore((state) => state.contentItemTooltipEnabled);
  const soundEnabled = useAppStore((state) => state.soundEnabled);
  const selectedLibraryId = useAppStore((state) => state.selectedLibraryId);
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const clearOrderedSelection = useSelectionStore((state) => state.clearSelection);

  // Stable action references from store
  const setTheme = useAppStore((state) => state.setTheme);
  const setWindowBehavior = useAppStore((state) => state.setWindowBehavior);
  const setAutoAppendComboSpace = useAppStore((state) => state.setAutoAppendComboSpace);
  const setContentItemTooltipEnabled = useAppStore((state) => state.setContentItemTooltipEnabled);
  const setSoundEnabled = useAppStore((state) => state.setSoundEnabled);
  const createLibrary = useAppStore((state) => state.createLibrary);
  const setAppLibraries = useAppStore((state) => state.setLibraries);
  const updateAppLibrary = useAppStore((state) => state.updateLibrary);
  const deleteLibrary = useAppStore((state) => state.deleteLibrary);
  const setSelectedLibraryId = useAppStore((state) => state.setSelectedLibraryId);

  // ========================================================================
  // Sort Mode
  // ========================================================================

  const contentSortMode = useContentSortMode();
  const setContentSortMode = useAppStore((state) => state.setContentSortMode);
  const contentSortDirection = useContentSortDirection();
  const setContentSortDirection = useAppStore((state) => state.setContentSortDirection);

  // ========================================================================
  // Modal Store Selectors
  // ========================================================================

  const openCreateContentModal = useModalStore((state) => state.openCreateContentModal);
  const openCreateLibraryModal = useModalStore((state) => state.openCreateLibraryModal);
  const openSettingsCenter = useModalStore((state) => state.openSettingsCenter);
  const openImportExportWizard = useModalStore((state) => state.openImportExportWizard);
  const openRenameLibraryModal = useModalStore((state) => state.openRenameLibraryModal);
  const openDeleteLibraryModal = useModalStore((state) => state.openDeleteLibraryModal);
  const openClearLibraryModal = useModalStore((state) => state.openClearLibraryModal);
  const closeClearLibraryModal = useModalStore((state) => state.closeClearLibraryModal);

  const isSettingsCenterOpen = useModalStore((state) => state.isSettingsCenterOpen);
  const closeSettingsCenter = useModalStore((state) => state.closeSettingsCenter);
  const isCreateContentModalOpen = useModalStore((state) => state.isCreateContentModalOpen);
  const isCreateLibraryModalOpen = useModalStore((state) => state.isCreateLibraryModalOpen);
  const closeCreateLibraryModal = useModalStore((state) => state.closeCreateLibraryModal);
  const isEditContentModalOpen = useModalStore((state) => state.isEditContentModalOpen);
  const isImportExportWizardOpen = useModalStore((state) => state.isImportExportWizardOpen);
  const closeImportExportWizard = useModalStore((state) => state.closeImportExportWizard);
  const isDeleteContentModalOpen = useModalStore((state) => state.isDeleteContentModalOpen);
  const isRenameLibraryModalOpen = useModalStore((state) => state.isRenameLibraryModalOpen);
  const closeRenameLibraryModal = useModalStore((state) => state.closeRenameLibraryModal);
  const isMoveContentModalOpen = useModalStore((state) => state.isMoveContentModalOpen);
  const isDeleteLibraryModalOpen = useModalStore((state) => state.isDeleteLibraryModalOpen);
  const isClearLibraryModalOpen = useModalStore((state) => state.isClearLibraryModalOpen);
  const closeDeleteLibraryModal = useModalStore((state) => state.closeDeleteLibraryModal);
  const isLicenseManagerOpen = useModalStore((state) => state.isLicenseManagerOpen);
  const openLicenseManager = useModalStore((state) => state.openLicenseManager);
  const closeLicenseManager = useModalStore((state) => state.closeLicenseManager);
  const isFullTextEditorModalOpen = useModalStore((state) => state.isFullTextEditorModalOpen);
  const renamingLibraryId = useModalStore((state) => state.renamingLibraryId);
  const deletingLibraryId = useModalStore((state) => state.deletingLibraryId);
  const isTemplateVariablesModalOpen = useTemplateVariablesStore(
    (state) => state.activeDialogMode === "inline" && state.isOpen,
  );

  // ========================================================================
  // Feature Hooks
  // ========================================================================

  const showAppNotice = useCallback(
    (message: string, type: "info" | "error" = "info") => {
      enqueueNotification({ message, type });
    },
    [enqueueNotification],
  );

  const { aiEngineConfig, handleAiEngineConfigChange, handleValidateAiProvider } = useAiEngineConfig();

  useInsertTimingLog();

  const {
    availableSearchTags,
    handleClearSearchTags,
    handleToggleSearchTag,
    isSearchActive,
    searchContentTypes,
    searchMatchRapidId,
    searchQuery,
    searchResults,
    searchResultsSortMode,
    searchScope,
    selectedSearchTags,
    setSearchContentTypes,
    setSearchMatchRapidId,
    setSearchQuery,
    setSearchScope,
  } = useContentSearch({ contents, currentLibraryContents: currentContents, libraries, selectedLibraryId });

  // Apply user-selected sort mode/direction to search results for display.
  // This overrides the default search-internal sort (recent-first or position-based)
  // with the same sort controls used by the main content list.
  const sortedSearchResults = React.useMemo(() => {
    if (!isSearchActive) {
      return [];
    }
    return sortContentsForDisplay(searchResults, contentSortMode, contentSortDirection);
  }, [searchResults, contentSortMode, contentSortDirection, isSearchActive]);

  const {
    handleLaunchAtStartupToggle,
    handlePasteHotkeyModeChange,
    isLaunchAtStartupAvailable,
    launchAtStartupEnabled,
    pasteHotkeyMode,
  } = useDesktopSettings({ showAppNotice });

  const { reloadAllDataAfterImport } = useLibraryRefresh();

  const { hideUserGuideOnStartup, handleUserGuideModalClose, handleOpenUserGuide, isUserGuideModalOpen } =
    useUserGuidePreference();

  // ========================================================================
  // Context Menu & Tauri Event Handling
  // ========================================================================

  React.useEffect(() => {
    if (!isTauriEnvironment()) return;

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    window.addEventListener("contextmenu", handleContextMenu);
    return () => window.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  useTauriEventListener<string>(
    "pi://lookup_failed",
    (event) => {
      const message =
        typeof event.payload === "string" && event.payload.trim().length > 0 ?
          event.payload
        : "Unable to resolve *-/=- trigger content.";
      showAppNotice(message, "error");
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[App] Failed to listen for pi://lookup_failed:", error);
      },
    },
  );

  useTauriEventListener<{ requestId: string; variables: string[] }>(
    "pi://template_values_requested",
    (event) => {
      void handleDirectInsertTemplateValuesRequest(event.payload);
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[App] Failed to listen for pi://template_values_requested:", error);
      },
    },
  );

  useTauriEventListener(
    "pi://insert_success",
    () => {
      playSound("/sounds/success-2.mp3");
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[App] Failed to listen for pi://insert_success:", error);
      },
    },
  );

  // ========================================================================
  // App Initialization
  // ========================================================================

  useAppInitialization();
  const { isLoading: isDataLoading, error: dataLoadError } = useDataLoader();
  const [isLoading, setIsLoading] = React.useState(true);

  React.useEffect(() => {
    const timer = setTimeout(() => setIsLoading(false), 500);
    return () => clearTimeout(timer);
  }, []);

  // App theme
  React.useEffect(() => {
    applyThemeToDocument(theme);
    if (theme === "system") {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      const handler = () => applyThemeToDocument("system");
      mediaQuery.addEventListener("change", handler);
      return () => mediaQuery.removeEventListener("change", handler);
    }
  }, [theme]);

  React.useEffect(() => {
    if (isSearchActive) {
      if (selectionScope === "content-list") {
        clearOrderedSelection();
      }
      return;
    }

    if (selectionScope === "search-results") {
      clearOrderedSelection();
    }
  }, [clearOrderedSelection, isSearchActive, selectionScope]);

  const contentListAreaRef = useRef<HTMLDivElement | null>(null);
  const [contentListHeight, setContentListHeight] = useState(MIN_CONTENT_LIST_HEIGHT);

  useLayoutEffect(() => {
    const contentListArea = contentListAreaRef.current;
    if (!contentListArea) {
      setContentListHeight((currentHeight) =>
        currentHeight === MIN_CONTENT_LIST_HEIGHT ? currentHeight : MIN_CONTENT_LIST_HEIGHT,
      );
      return;
    }

    const updateHeight = () => {
      const style = window.getComputedStyle(contentListArea);
      const paddingTop = Number.parseFloat(style.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
      const nextHeight = calculateContentListHeight(
        contentListArea.clientHeight,
        paddingTop,
        paddingBottom,
        MIN_CONTENT_LIST_HEIGHT,
      );
      setContentListHeight((currentHeight) => (currentHeight === nextHeight ? currentHeight : nextHeight));
    };

    updateHeight();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(contentListArea);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateHeight);
    return () => window.removeEventListener("resize", updateHeight);
  }, [isLoading, isDataLoading]);

  // Global keyboard shortcuts — called before early-return to maintain consistent hook order
  useEscKeyInterceptor();

  const currentLibraryContentIds = useMemo(() => currentContents.map((c) => c.id), [currentContents]);

  useGlobalAppShortcuts({
    isLicenseManagerOpen,
    openCreateLibraryModal,
    openCreateContentModal,
    closeLicenseManager,
    isSearchActive,
    sortedSearchResults,
    currentLibraryContentIds,
  });

  // ========================================================================
  // Quick Insert & Combo Insert
  // ========================================================================

  const quickInsertResult = useQuickInsert({
    onInsertError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  const comboIndicatorData = useComboInsert();

  // ========================================================================
  // Window Behavior & Keyboard Handler
  // ========================================================================

  useWindowBehaviorSync();

  useQuickInsertKeyHandler({
    onInserted: (result) => {
      if (result.needs_manual_paste) {
        showAppNotice(
          result.message || "Manual paste required. Press your configured paste shortcut to paste.",
          "info",
        );
      }
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  // ========================================================================
  // Library/Content Handlers
  // ========================================================================

  const renamingLibraryInfo = renamingLibraryId ? (libraryById.get(renamingLibraryId) ?? null) : null;
  const deletingLibraryInfo = deletingLibraryId ? (libraryById.get(deletingLibraryId) ?? null) : null;

  const handleSelectLibrary = useCallback(
    (libraryId: string) => {
      const id = parseInt(libraryId, 10);
      setSelectedLibraryId(id);
      clearContentSelectionInStores();
    },
    [setSelectedLibraryId],
  );

  const handleSelectSearchResult = useCallback(
    (content: Content, options?: { ctrlKey?: boolean; shiftKey?: boolean }) => {
      setSelectedLibraryId(content.library_id);
      const isCtrl = options?.ctrlKey ?? false;
      const isShift = options?.shiftKey ?? false;

      if (isShift && isCtrl) {
        // Shift+Ctrl/Cmd: extend range (append to existing selection)
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        extendRangeContentInStores(content.id, resultContentIds, "search-results");
        useAppStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isShift) {
        // Shift: range select from anchor to clicked item
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        selectRangeContentInStores(content.id, resultContentIds, "search-results");
        useAppStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isCtrl) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        useAppStore.getState().setFocusContentId(content.id);
        return;
      }

      toggleSingleContentInStores(content.id, "search-results");
      useAppStore.getState().setFocusContentId(content.id);
    },
    [setSelectedLibraryId, sortedSearchResults],
  );

  const handleThemeChange = useCallback((newTheme: ThemeMode) => setTheme(newTheme), [setTheme]);

  const handleWindowBehaviorChange = useCallback(
    (newBehavior: WindowBehavior) => setWindowBehavior(newBehavior),
    [setWindowBehavior],
  );

  const handleCreateLibrary = useCallback(
    async (name: string) => {
      try {
        const createdLibrary = await createLibraryApi(name, "custom");
        createLibrary(createdLibrary);
        setSelectedLibraryId(createdLibrary.id);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error("Failed to create library:", errorMessage);
        throw new Error(errorMessage);
      }
    },
    [createLibrary, setSelectedLibraryId],
  );

  const handleRenameLibrary = useCallback(
    async (id: number, name: string) => {
      try {
        const updatedLibrary = await updateLibraryApi(id, name);
        updateAppLibrary(id, { name: updatedLibrary.name, updated_at: updatedLibrary.updated_at });
      } catch (error) {
        console.error("Failed to rename library:", error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to rename library: ${message}`, "error");
      }
    },
    [showAppNotice, updateAppLibrary],
  );

  const handleDeleteLibrary = useCallback(
    async (id: number) => {
      try {
        await deleteLibraryApi(id);
        deleteLibrary(id);
      } catch (error) {
        console.error("Failed to delete library:", error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to delete library: ${message}`, "error");
      }
    },
    [deleteLibrary, showAppNotice],
  );

  const handleLibraryContextMenu = useCallback((_libraryId: string, event: React.MouseEvent) => {
    event.preventDefault();
    // Reserved for custom context menu integration.
  }, []);

  const handleCreateContent = useCallback(() => {
    openCreateContentModal();
  }, [openCreateContentModal]);

  const handleGoHome = useCallback(() => {
    setSelectedLibraryId(null);
    setSearchQuery("");
    clearContentSelectionInStores();
  }, [setSelectedLibraryId, setSearchQuery]);

  const handleRenameLibraryClick = useCallback(
    (libraryId: string) => openRenameLibraryModal(parseInt(libraryId, 10)),
    [openRenameLibraryModal],
  );

  const handleDeleteLibraryClick = useCallback(
    (libraryId: string) => openDeleteLibraryModal(parseInt(libraryId, 10)),
    [openDeleteLibraryModal],
  );

  const handleClearLibrary = useCallback(() => {
    openClearLibraryModal();
  }, [openClearLibraryModal]);

  const handleClearLibrarySuccess = useCallback(() => {
    if (selectedLibraryId === null) return;
    const appState = useAppStore.getState();
    const remainingContents = appState.contents.filter((content) => content.library_id !== selectedLibraryId);
    appState.setContents(remainingContents);
  }, [selectedLibraryId]);

  const handleMoveContents = useCallback(async (contentIds: number[], toLibraryId: number) => {
    await moveContentsBetweenLibraries(contentIds, toLibraryId);
    clearContentSelectionInStores();
  }, []);

  // handleMoveLibraryLeft uses getState() pattern to avoid stale closures.
  // The function reads current libraries from store at call time, not at render time.
  const handleMoveLibraryLeft = useCallback(
    async (libraryId: string) => {
      const libraryIdNum = parseInt(libraryId, 10);
      const appState = useAppStore.getState();
      const libraries = appState.libraries;

      // Filter out clipboard history library and sort by position
      const customLibraries = libraries
        .filter((lib) => lib.library_type !== "clipboard")
        .sort((a, b) => a.position - b.position);

      const currentIndex = customLibraries.findIndex((lib) => lib.id === libraryIdNum);
      if (currentIndex <= 0) return; // Cannot move left if already at first position

      // Swap positions with the library to the left
      const leftLibrary = customLibraries[currentIndex - 1];
      const currentLibrary = customLibraries[currentIndex];
      // positionFromLeft is what leftLibrary will have after swap (currentLibrary's position)
      // positionFromCurrent is what currentLibrary will have after swap (leftLibrary's position)
      const positionFromLeft = currentLibrary.position;
      const positionFromCurrent = leftLibrary.position;

      try {
        // Call API to update positions
        await reorderLibrariesApi([leftLibrary.id, currentLibrary.id]);
        // Update local state by swapping positions
        const updatedLibraries = libraries.map((lib) => {
          if (lib.id === leftLibrary.id) {
            return { ...lib, position: positionFromLeft };
          }
          if (lib.id === currentLibrary.id) {
            return { ...lib, position: positionFromCurrent };
          }
          return lib;
        });
        appState.setLibraries(updatedLibraries);
      } catch (error) {
        console.error("Failed to reorder libraries:", error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to reorder library: ${message}`, "error");
      }
    },
    [showAppNotice],
  );

  // handleMoveLibraryRight uses getState() pattern to avoid stale closures.
  // The function reads current libraries from store at call time, not at render time.
  const handleMoveLibraryRight = useCallback(
    async (libraryId: string) => {
      const libraryIdNum = parseInt(libraryId, 10);
      const appState = useAppStore.getState();
      const libraries = appState.libraries;

      // Filter out clipboard history library and sort by position
      const customLibraries = libraries
        .filter((lib) => lib.library_type !== "clipboard")
        .sort((a, b) => a.position - b.position);

      const currentIndex = customLibraries.findIndex((lib) => lib.id === libraryIdNum);
      if (currentIndex < 0 || currentIndex >= customLibraries.length - 1) return; // Cannot move right if already at last position

      // Swap positions with the library to the right
      const rightLibrary = customLibraries[currentIndex + 1];
      const currentLibrary = customLibraries[currentIndex];
      // positionFromRight is what rightLibrary will have after swap (currentLibrary's position)
      // positionFromCurrent is what currentLibrary will have after swap (rightLibrary's position)
      const positionFromRight = currentLibrary.position;
      const positionFromCurrent = rightLibrary.position;

      try {
        // Call API to update positions
        await reorderLibrariesApi([currentLibrary.id, rightLibrary.id]);
        // Update local state by swapping positions
        const updatedLibraries = libraries.map((lib) => {
          if (lib.id === rightLibrary.id) {
            return { ...lib, position: positionFromRight };
          }
          if (lib.id === currentLibrary.id) {
            return { ...lib, position: positionFromCurrent };
          }
          return lib;
        });
        appState.setLibraries(updatedLibraries);
      } catch (error) {
        console.error("Failed to reorder libraries:", error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to reorder library: ${message}`, "error");
      }
    },
    [showAppNotice],
  );

  // ========================================================================
  // Render
  // ========================================================================

  if (isLoading || isDataLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <LoadingState type="spinner" message={dataLoadError ? `Error: ${dataLoadError}` : t("loading.spinner")} />
      </div>
    );
  }

  return (
    <ErrorBoundary onGoHome={handleGoHome} onOpenSettings={openSettingsCenter}>
      <div className="h-screen flex flex-col bg-background overflow-hidden relative">
        {/* Navigation bar */}
        <NavBar
          theme={theme}
          windowBehavior={windowBehavior}
          autoAppendComboSpace={autoAppendComboSpace}
          contentItemTooltipEnabled={contentItemTooltipEnabled}
          soundEnabled={soundEnabled}
          isPro={isPro}
          onThemeChange={handleThemeChange}
          onWindowBehaviorChange={handleWindowBehaviorChange}
          onToggleAutoAppendComboSpace={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
          onToggleContentItemTooltip={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
          onToggleSoundEnabled={() => setSoundEnabled(!soundEnabled)}
          onUserGuideClick={handleOpenUserGuide}
          onLicenseClick={openLicenseManager}
          onOpenSettings={openSettingsCenter}
        />

        {/* Main content area */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Library list */}
          <div className="px-4 py-3 border-b border-border/20 bg-surface">
            <LibraryList
              libraries={libraryListData}
              selectedLibraryId={selectedLibraryId?.toString() || ""}
              onSelectLibrary={handleSelectLibrary}
              onCreateLibrary={openCreateLibraryModal}
              onLibraryContextMenu={handleLibraryContextMenu}
              onRenameLibrary={handleRenameLibraryClick}
              onDeleteLibrary={handleDeleteLibraryClick}
              onClearLibrary={handleClearLibrary}
              onMoveLibraryLeft={handleMoveLibraryLeft}
              onMoveLibraryRight={handleMoveLibraryRight}
            />
          </div>

          {/* Search panel */}
          <SearchPanel
            query={searchQuery}
            onQueryChange={setSearchQuery}
            scope={searchScope}
            onScopeChange={setSearchScope}
            contentTypes={searchContentTypes}
            onContentTypesChange={setSearchContentTypes}
            matchRapidId={searchMatchRapidId}
            onMatchRapidIdChange={setSearchMatchRapidId}
            availableTags={availableSearchTags}
            selectedTags={selectedSearchTags}
            onToggleTag={handleToggleSearchTag}
            onClearTags={handleClearSearchTags}
            isSearchActive={isSearchActive}
            resultCount={searchResults.length}
            rightSlot={
              <div className="flex items-center">
                <SortModeSelector
                  sortMode={contentSortMode}
                  onChange={setContentSortMode}
                  disabled={isSearchActive ? searchResults.length === 0 : currentContents.length === 0}
                />
                <SortDirectionToggle
                  direction={contentSortDirection}
                  onChange={setContentSortDirection}
                  disabled={
                    (isSearchActive ? searchResults.length === 0 : currentContents.length === 0) ||
                    contentSortMode === "manual"
                  }
                />
              </div>
            }
          />
          {/* Content list area */}
          <div
            ref={contentListAreaRef}
            data-testid="content-list-area"
            className="flex-1 py-4 pl-4 overflow-hidden relative z-0"
          >
            {libraries.length === 0 ?
              <EmptyState type="no-libraries" onCreateLibrary={openCreateLibraryModal} />
            : isSearchActive ?
              <Suspense fallback={null}>
                <LazySearchResultsList
                  results={sortedSearchResults}
                  selectedContentId={selectedContentId}
                  height={contentListHeight}
                  showContentItemTooltip={contentItemTooltipEnabled}
                  aiEngineConfig={aiEngineConfig}
                  sortMode={searchResultsSortMode}
                  onSelectResult={handleSelectSearchResult}
                />
              </Suspense>
            : currentContents.length === 0 ?
              <EmptyState type="no-contents" />
            : <ContentList
                contents={currentContents}
                libraryId={selectedLibraryId || 0}
                aiEngineConfig={aiEngineConfig}
                height={contentListHeight}
                isLoading={moveState.isLoading}
                errorMessage={moveState.errorMessage}
                showContentItemTooltip={contentItemTooltipEnabled}
              />
            }
          </div>
        </div>

        {/* Floating create content button */}
        <CreateContentButton isVisible={selectedLibraryId !== null} onCreateContent={handleCreateContent} />

        {/* Modals */}
        <Suspense fallback={null}>
          {isSettingsCenterOpen && (
            <LazySettingsCenterModal
              isOpen={isSettingsCenterOpen}
              onClose={closeSettingsCenter}
              autoAppendComboSpace={autoAppendComboSpace}
              onToggleAutoAppendComboSpace={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
              launchAtStartupEnabled={launchAtStartupEnabled}
              isLaunchAtStartupAvailable={isLaunchAtStartupAvailable}
              onToggleLaunchAtStartup={handleLaunchAtStartupToggle}
              windowBehavior={windowBehavior}
              onWindowBehaviorChange={handleWindowBehaviorChange}
              pasteHotkeyMode={pasteHotkeyMode}
              onPasteHotkeyModeChange={handlePasteHotkeyModeChange}
              contentItemTooltipEnabled={contentItemTooltipEnabled}
              onToggleContentItemTooltip={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
              soundEnabled={soundEnabled}
              onToggleSoundEnabled={() => setSoundEnabled(!soundEnabled)}
              theme={theme}
              onThemeChange={handleThemeChange}
              onOpenImportExportWizard={openImportExportWizard}
              onOpenUserGuide={handleOpenUserGuide}
              onOpenLicenseManager={openLicenseManager}
              isPro={isPro}
              aiEngineConfig={aiEngineConfig}
              onAiEngineConfigChange={handleAiEngineConfigChange}
              onValidateAiProvider={handleValidateAiProvider}
            />
          )}

          {isLicenseManagerOpen && <LicenseManager onClose={closeLicenseManager} />}

          {isUserGuideModalOpen && (
            <LazyUserGuideModal
              isOpen={isUserGuideModalOpen}
              onClose={handleUserGuideModalClose}
              onCreateLibrary={openCreateLibraryModal}
              defaultHideOnStartup={hideUserGuideOnStartup}
            />
          )}

          {isCreateLibraryModalOpen && (
            <LazyCreateLibraryModal
              isOpen={isCreateLibraryModalOpen}
              onClose={closeCreateLibraryModal}
              onCreateLibrary={handleCreateLibrary}
              customLibraryCount={customLibraryCount}
              isProUser={isPro}
            />
          )}

          {isRenameLibraryModalOpen && (
            <LazyRenameLibraryModal
              isOpen={isRenameLibraryModalOpen}
              onClose={closeRenameLibraryModal}
              onRenameLibrary={(libraryId, name) => handleRenameLibrary(parseInt(libraryId, 10), name)}
              libraryId={renamingLibraryId?.toString() || ""}
              libraryName={renamingLibraryInfo?.name || ""}
            />
          )}

          {isDeleteLibraryModalOpen && (
            <LazyDeleteLibraryModal
              isOpen={isDeleteLibraryModalOpen}
              onClose={closeDeleteLibraryModal}
              onDeleteLibrary={(libraryId) => handleDeleteLibrary(parseInt(libraryId, 10))}
              libraryId={deletingLibraryId?.toString() || ""}
              libraryName={deletingLibraryInfo?.name || ""}
              isClipboardHistory={deletingLibraryInfo?.library_type === "clipboard"}
              contentCount={contentCountByLibrary.get(deletingLibraryId ?? NaN) ?? 0}
            />
          )}

          {isClearLibraryModalOpen && (
            <LazyClearLibraryModal
              isOpen={isClearLibraryModalOpen}
              onClose={closeClearLibraryModal}
              libraryId={Number(selectedLibraryId)}
              libraryName={libraryById.get(selectedLibraryId ?? NaN)?.name ?? ""}
              contentCount={currentContents.length}
              onSuccess={handleClearLibrarySuccess}
            />
          )}

          {isImportExportWizardOpen && (
            <LazyLibraryImportExportWizardModal
              isOpen={isImportExportWizardOpen}
              onClose={closeImportExportWizard}
              onImportFinished={reloadAllDataAfterImport}
              isProUser={isPro}
            />
          )}

          {isCreateContentModalOpen && <LazyCreateContentModal />}
          {isEditContentModalOpen && <LazyEditContentModal />}
          {isDeleteContentModalOpen && <LazyDeleteContentModal />}
          {isMoveContentModalOpen && <LazyMoveContentModal onMoveContent={handleMoveContents} />}
          {isTemplateVariablesModalOpen && <LazyTemplateVariablesModal />}
          {isFullTextEditorModalOpen && <LazyFullTextEditorModal />}
        </Suspense>

        {/* Quick Insert & Combo Insert indicators */}
        <InputIndicator locateResult={quickInsertResult} contents={contents} />
        <ComboIndicator {...comboIndicatorData} />

        <NotificationCenter />
      </div>
    </ErrorBoundary>
  );
};

export default App;
