/**
 * App Component
 * Press Insert main app entry point — orchestrates features via hooks
 * and delegates UI composition to AppShell and keyboard handling to
 * AppShortcuts. Most of the legacy inline state extraction and effect
 * setup moved to focused modules; this file is now the wiring layer.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "./i18n";
import { LoadingState } from "./components/LoadingState";
import { AppShell } from "./AppShell";
import { AppShortcuts } from "./AppShortcuts";
import { useQuickInsert } from "./hooks/useQuickInsert";
import { useComboInsert } from "./hooks/useComboInsert";
import { useAiEngineConfig } from "./hooks/useAiEngineConfig";
import { useDesktopSettings } from "./hooks/useDesktopSettings";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { useUserGuidePreference } from "./hooks/useUserGuidePreference";
import { useQuickInsertKeyHandler } from "./hooks/useQuickInsertKeyHandler";
import { useWindowBehaviorSync } from "./hooks/useWindowBehaviorSync";
import { useAppInitialization } from "./hooks/useAppInitialization";
import { useDataLoader } from "./hooks/useDataLoader";
import { useContentSearch } from "./hooks/useContentSearch";
import { useInsertTimingLog } from "./hooks/useInsertTimingLog";
import { useTauriEventListener } from "./hooks/useTauriEventListener";
import {
  useAppStore,
  useAppLibraryViewData,
  useTheme,
  useWindowBehavior,
  useIsPro,
  useNotificationStore,
  useContentUiStore,
  useModalStore,
  useTemplateVariablesStore,
  moveContentsBetweenLibraries,
  applyThemeToDocument,
} from "./store";
import { useContentDataStore } from "./store/useContentDataStore";
import { useSelectionStore } from "./store/useSelectionStore";
import {
  clearContentSelectionInStores,
  extendRangeContentInStores,
  selectRangeContentInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from "./store/selectedContentSync";
import {
  createLibrary as createLibraryApi,
  updateLibrary as updateLibraryApi,
  deleteLibrary as deleteLibraryApi,
  reorderLibraries as reorderLibrariesApi,
} from "./api/tauri";
import { sortContentsForDisplay } from "./utils/contentReorder";
import { hasTauriEventBridge, isTauriEnvironment } from "./utils/tauriEnvironment";
import { handleDirectInsertTemplateValuesRequest } from "./utils/directInsertTemplateBridge";
import { playSound } from "./utils/sound";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "./utils/contentListLayout";
import type { Content, ThemeMode, WindowBehavior } from "./types";

const App = () => {
  const { t } = useI18n();

  // ========================================================================
  // Domain Data
  // ========================================================================

  const libraries = useAppStore((state) => state.libraries);
  const contents = useAppStore((state) => state.contents);
  const { contentCountByLibrary, currentContents, customLibraryCount, libraryById, libraryListData } =
    useAppLibraryViewData();
  const moveState = useContentUiStore((state) => state.moveState);
  const selectedContentId = useContentDataStore((state) => state.selectedContentId);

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
  const setSelectedLibraryId = useAppStore((state) => state.setSelectedLibraryId);
  const setContentSortMode = useAppStore((state) => state.setContentSortMode);
  const setContentSortDirection = useAppStore((state) => state.setContentSortDirection);
  const contentSortMode = useAppStore((state) => state.contentSortMode);
  const contentSortDirection = useAppStore((state) => state.contentSortDirection);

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
  const isClearLibraryModalOpen = useModalStore((state) => state.isClearLibraryModalOpen);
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
  // Notice helper + feature hooks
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

  const sortedSearchResults = useMemo(() => {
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
  // Init / data loading
  // ========================================================================

  useAppInitialization();
  const { isLoading: isDataLoading, error: dataLoadError } = useDataLoader();
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setIsLoading(false), 500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    applyThemeToDocument(theme);
    if (theme === "system") {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      const handler = () => applyThemeToDocument("system");
      mediaQuery.addEventListener("change", handler);
      return () => mediaQuery.removeEventListener("change", handler);
    }
  }, [theme]);

  useEffect(() => {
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

  useEffect(() => {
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
  // Content list area height observer
  // ========================================================================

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

  const currentLibraryContentIds = useMemo(() => currentContents.map((c) => c.id), [currentContents]);

  // ========================================================================
  // Quick Insert & Combo Insert
  // ========================================================================

  const quickInsert = useQuickInsert({
    onInsertError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  const comboInsert = useComboInsert();

  // ========================================================================
  // Window behavior & keyboard handler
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
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        extendRangeContentInStores(content.id, resultContentIds, "search-results");
        useAppStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isShift) {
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
        useAppStore.getState().createLibrary(createdLibrary);
        setSelectedLibraryId(createdLibrary.id);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error("Failed to create library:", errorMessage);
        throw new Error(errorMessage);
      }
    },
    [setSelectedLibraryId],
  );

  const handleRenameLibrary = useCallback(
    async (id: number, name: string) => {
      try {
        const updatedLibrary = await updateLibraryApi(id, name);
        useAppStore.getState().updateLibrary(id, { name: updatedLibrary.name, updated_at: updatedLibrary.updated_at });
      } catch (error) {
        console.error("Failed to rename library:", error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to rename library: ${message}`, "error");
      }
    },
    [showAppNotice],
  );

  const handleDeleteLibrary = useCallback(
    async (id: number) => {
      try {
        await deleteLibraryApi(id);
        useAppStore.getState().deleteLibrary(id);
      } catch (error) {
        console.error("Failed to delete library:", error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to delete library: ${message}`, "error");
      }
    },
    [showAppNotice],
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

  const handleMoveToLibrary = useCallback((libraryId: string) => {
    const { sharedSwapContentIds } = useContentUiStore.getState();
    if (sharedSwapContentIds.length === 0) return;

    const targetLibraryId = parseInt(libraryId, 10);
    void moveContentsBetweenLibraries(sharedSwapContentIds, targetLibraryId).then(() => {
      useContentUiStore.getState().clearSharedSwapContentIds();
      playSound("/sounds/success-3.mp3");
    });
  }, []);

  const handleMoveLibraryLeft = useCallback(
    async (libraryId: string) => {
      const libraryIdNum = parseInt(libraryId, 10);
      const appState = useAppStore.getState();
      const librariesSnapshot = appState.libraries;

      const customLibraries = librariesSnapshot
        .filter((lib) => lib.library_type !== "clipboard")
        .sort((a, b) => a.position - b.position);

      const currentIndex = customLibraries.findIndex((lib) => lib.id === libraryIdNum);
      if (currentIndex <= 0) return;

      const reordered = [...customLibraries];
      [reordered[currentIndex - 1], reordered[currentIndex]] = [reordered[currentIndex], reordered[currentIndex - 1]];

      try {
        await reorderLibrariesApi(reordered.map((lib) => lib.id));
        const updatedLibraries = librariesSnapshot.map((lib) => {
          if (lib.library_type === "clipboard") return lib;
          const newIndex = reordered.findIndex((r) => r.id === lib.id);
          return { ...lib, position: newIndex };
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

  const handleMoveLibraryRight = useCallback(
    async (libraryId: string) => {
      const libraryIdNum = parseInt(libraryId, 10);
      const appState = useAppStore.getState();
      const librariesSnapshot = appState.libraries;

      const customLibraries = librariesSnapshot
        .filter((lib) => lib.library_type !== "clipboard")
        .sort((a, b) => a.position - b.position);

      const currentIndex = customLibraries.findIndex((lib) => lib.id === libraryIdNum);
      if (currentIndex < 0 || currentIndex >= customLibraries.length - 1) return;

      const reordered = [...customLibraries];
      [reordered[currentIndex], reordered[currentIndex + 1]] = [reordered[currentIndex + 1], reordered[currentIndex]];

      try {
        await reorderLibrariesApi(reordered.map((lib) => lib.id));
        const updatedLibraries = librariesSnapshot.map((lib) => {
          if (lib.library_type === "clipboard") return lib;
          const newIndex = reordered.findIndex((r) => r.id === lib.id);
          return { ...lib, position: newIndex };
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
    <>
      <AppShortcuts
        isLicenseManagerOpen={isLicenseManagerOpen}
        openCreateLibraryModal={openCreateLibraryModal}
        openCreateContentModal={openCreateContentModal}
        closeLicenseManager={closeLicenseManager}
        isSearchActive={isSearchActive}
        sortedSearchResults={sortedSearchResults}
        currentLibraryContentIds={currentLibraryContentIds}
        onMoveLibraryLeft={handleMoveLibraryLeft}
        onMoveLibraryRight={handleMoveLibraryRight}
      />
      <AppShell
        theme={theme}
        windowBehavior={windowBehavior}
        isPro={isPro}
        autoAppendComboSpace={autoAppendComboSpace}
        contentItemTooltipEnabled={contentItemTooltipEnabled}
        soundEnabled={soundEnabled}
        onThemeChange={handleThemeChange}
        onWindowBehaviorChange={handleWindowBehaviorChange}
        onToggleAutoAppendComboSpace={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
        onToggleContentItemTooltip={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
        onToggleSoundEnabled={() => setSoundEnabled(!soundEnabled)}
        onUserGuideClick={handleOpenUserGuide}
        onLicenseClick={openLicenseManager}
        onOpenSettings={openSettingsCenter}
        libraryListData={libraryListData}
        librariesCount={libraries.length}
        selectedLibraryId={selectedLibraryId}
        onSelectLibrary={handleSelectLibrary}
        onCreateLibrary={openCreateLibraryModal}
        onLibraryContextMenu={handleLibraryContextMenu}
        onRenameLibrary={handleRenameLibraryClick}
        onDeleteLibrary={handleDeleteLibraryClick}
        onClearLibrary={handleClearLibrary}
        onMoveLibraryLeft={handleMoveLibraryLeft}
        onMoveLibraryRight={handleMoveLibraryRight}
        onMoveToLibrary={handleMoveToLibrary}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        searchScope={searchScope}
        onSearchScopeChange={setSearchScope}
        searchContentTypes={searchContentTypes}
        onSearchContentTypesChange={setSearchContentTypes}
        searchMatchRapidId={searchMatchRapidId}
        onSearchMatchRapidIdChange={setSearchMatchRapidId}
        availableSearchTags={availableSearchTags}
        selectedSearchTags={selectedSearchTags}
        onToggleSearchTag={handleToggleSearchTag}
        onClearSearchTags={handleClearSearchTags}
        isSearchActive={isSearchActive}
        searchResultsCount={searchResults.length}
        contentSortMode={contentSortMode}
        onContentSortModeChange={setContentSortMode}
        contentSortDirection={contentSortDirection}
        onContentSortDirectionChange={setContentSortDirection}
        currentContents={currentContents}
        contentListHeight={contentListHeight}
        contentListAreaRef={contentListAreaRef}
        selectedContentId={selectedContentId}
        isMoveLoading={moveState.isLoading}
        moveErrorMessage={moveState.errorMessage}
        sortedSearchResults={sortedSearchResults}
        aiEngineConfig={aiEngineConfig}
        searchResultsSortMode={searchResultsSortMode}
        onSelectSearchResult={handleSelectSearchResult}
        onCreateContent={handleCreateContent}
        isSettingsCenterOpen={isSettingsCenterOpen}
        closeSettingsCenter={closeSettingsCenter}
        launchAtStartupEnabled={launchAtStartupEnabled}
        isLaunchAtStartupAvailable={isLaunchAtStartupAvailable}
        onToggleLaunchAtStartup={handleLaunchAtStartupToggle}
        pasteHotkeyMode={pasteHotkeyMode}
        onPasteHotkeyModeChange={handlePasteHotkeyModeChange}
        onOpenImportExportWizard={openImportExportWizard}
        onValidateAiProvider={handleValidateAiProvider}
        onAiEngineConfigChange={handleAiEngineConfigChange}
        onOpenUserGuide={handleOpenUserGuide}
        onOpenLicenseManager={openLicenseManager}
        isLicenseManagerOpen={isLicenseManagerOpen}
        closeLicenseManager={closeLicenseManager}
        isUserGuideModalOpen={isUserGuideModalOpen}
        onUserGuideModalClose={handleUserGuideModalClose}
        onCreateLibraryFromUserGuide={openCreateLibraryModal}
        hideUserGuideOnStartup={hideUserGuideOnStartup}
        isCreateLibraryModalOpen={isCreateLibraryModalOpen}
        closeCreateLibraryModal={closeCreateLibraryModal}
        onCreateLibrarySubmit={handleCreateLibrary}
        customLibraryCount={customLibraryCount}
        isRenameLibraryModalOpen={isRenameLibraryModalOpen}
        closeRenameLibraryModal={closeRenameLibraryModal}
        renamingLibraryId={renamingLibraryId}
        renamingLibraryName={renamingLibraryInfo?.name || ""}
        onRenameLibrarySubmit={(libraryId, name) => handleRenameLibrary(parseInt(libraryId, 10), name)}
        isDeleteLibraryModalOpen={isDeleteLibraryModalOpen}
        closeDeleteLibraryModal={closeDeleteLibraryModal}
        deletingLibraryId={deletingLibraryId}
        deletingLibraryName={deletingLibraryInfo?.name || ""}
        isDeletingClipboardHistory={deletingLibraryInfo?.library_type === "clipboard"}
        deletingLibraryContentCount={contentCountByLibrary.get(deletingLibraryId ?? NaN) ?? 0}
        onDeleteLibrarySubmit={(libraryId) => handleDeleteLibrary(parseInt(libraryId, 10))}
        isClearLibraryModalOpen={isClearLibraryModalOpen}
        closeClearLibraryModal={closeClearLibraryModal}
        currentClearLibraryId={Number(selectedLibraryId)}
        currentClearLibraryName={libraryById.get(selectedLibraryId ?? NaN)?.name ?? ""}
        currentClearLibraryContentCount={currentContents.length}
        onClearLibrarySuccess={handleClearLibrarySuccess}
        isImportExportWizardOpen={isImportExportWizardOpen}
        closeImportExportWizard={closeImportExportWizard}
        onImportFinished={reloadAllDataAfterImport}
        isCreateContentModalOpen={isCreateContentModalOpen}
        isEditContentModalOpen={isEditContentModalOpen}
        isDeleteContentModalOpen={isDeleteContentModalOpen}
        isMoveContentModalOpen={isMoveContentModalOpen}
        onMoveContents={handleMoveContents}
        isTemplateVariablesModalOpen={isTemplateVariablesModalOpen}
        isFullTextEditorModalOpen={isFullTextEditorModalOpen}
        onGoHome={handleGoHome}
        quickInsert={quickInsert}
        comboInsert={comboInsert}
        contents={contents}
      />
    </>
  );
};

export default App;
