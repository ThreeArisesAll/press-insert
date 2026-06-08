/**
 * AppShell — self-sufficient UI component
 *
 * Reads store state directly via hooks, defines handlers, and renders the
 * Press Insert main layout: NavBar + LibraryList + SearchPanel + ContentList +
 * Quick/Combo indicators + modal stack.
 *
 * Initialization side effects are delegated to AppInitializer, keyboard
 * shortcuts to ShortcutLayer, and modal rendering to ModalManager.
 */

import React, { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Content, LibraryId, ThemeMode, WindowBehavior } from "./types";
import { asLibraryId } from "./types";
import {
  useTheme,
  useWindowBehavior,
  useIsPro,
  useAutoAppendComboSpace,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useContentSortMode,
  useContentSortDirection,
  useUIActions,
  useAppLibraryViewData,
  useNotificationStore,
  useContentUiStore,
  useModalStore,
} from "./store";
import { useLibraryStore } from "./store/useLibraryStore";
import { useContentDataStore } from "./store/useContentDataStore";
import { useSelectionStore } from "./store/useSelectionStore";
import {
  clearContentSelectionInStores,
  extendRangeContentInStores,
  selectRangeContentInStores,
  toggleCtrlSelectedContentInStores,
  toggleSingleContentInStores,
} from "./store/selectedContentSync";
import { sortContentsForDisplay } from "./utils/contentReorder";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "./utils/contentListLayout";
import { useContentSearch } from "./hooks/useContentSearch";
import { useQuickInsert } from "./hooks/useQuickInsert";
import { useComboInsert } from "./hooks/useComboInsert";
import { useAiEngineConfig } from "./hooks/useAiEngineConfig";
import { useUserGuidePreference } from "./hooks/useUserGuidePreference";
import { useLibraryHandlers } from "./hooks/useLibraryHandlers";
import { NavBar } from "./components/NavBar";
import { LibraryList } from "./components/LibraryList";
import { ContentList } from "./components/ContentList";
import { NotificationCenter } from "./components";
import { SearchPanel } from "./components/SearchPanel";
import { SortModeSelector } from "./components/ContentList/SortModeSelector";
import { SortDirectionToggle } from "./components/ContentList/SortDirectionToggle";
import { EmptyState } from "./components/EmptyState";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CreateContentButton } from "./components/CreateContentButton";
import { InputIndicator } from "./components/InputIndicator";
import { ComboIndicator } from "./components/ComboIndicator";
import { AppInitializer } from "./AppInitializer";
import { ShortcutLayer } from "./ShortcutLayer";
import { ModalManager } from "./ModalManager";

// Lazy-loaded search results (not a modal, but lazily loaded)
const LazySearchResultsList = React.lazy(() =>
  import("./components/SearchResultsList").then((m) => ({ default: m.SearchResultsList })),
);

export function AppShell() {
  // ========================================================================
  // Domain Data — read directly from sub-stores
  // ========================================================================

  const libraries = useLibraryStore((state) => state.libraries);
  const contents = useContentDataStore((state) => state.contents);
  const { currentContents, libraryListData } = useAppLibraryViewData();
  const moveState = useContentUiStore((state) => state.moveState);
  const selectedContentId = useContentDataStore((state) => state.selectedContentId);

  // ========================================================================
  // UI Preferences — read directly from sub-stores
  // ========================================================================

  const theme = useTheme();
  const windowBehavior = useWindowBehavior();
  const isPro = useIsPro();
  const autoAppendComboSpace = useAutoAppendComboSpace();
  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const contentSortMode = useContentSortMode();
  const contentSortDirection = useContentSortDirection();

  const {
    setTheme,
    setWindowBehavior,
    setAutoAppendComboSpace,
    setContentItemTooltipEnabled,
    setSoundEnabled,
    setContentSortMode,
    setContentSortDirection,
  } = useUIActions();

  // ========================================================================
  // Notice helper
  // ========================================================================

  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const showAppNotice = useCallback(
    (message: string, type: "info" | "error" = "info") => {
      enqueueNotification({ message, type });
    },
    [enqueueNotification],
  );

  // ========================================================================
  // Feature hooks
  // ========================================================================

  const { aiEngineConfig, handleAiEngineConfigChange, handleValidateAiProvider } = useAiEngineConfig();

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
  }, []);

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
  // Library Handlers
  // ========================================================================

  const openModal = useModalStore((state) => state.openModal);
  const openRenameLibraryModal = useCallback((id: LibraryId) => openModal("renameLibrary", { libraryId: id }), [openModal]);
  const openDeleteLibraryModal = useCallback((id: LibraryId) => openModal("deleteLibrary", { libraryId: id }), [openModal]);
  const openClearLibraryModal = useCallback(() => openModal("clearLibrary"), [openModal]);
  const openCreateContentModal = useCallback(() => openModal("createContent"), [openModal]);
  const openCreateLibraryModal = useCallback(() => openModal("createLibrary"), [openModal]);
  const openSettingsCenter = useCallback(() => openModal("settingsCenter"), [openModal]);
  const openLicenseManager = useCallback(() => openModal("licenseManager"), [openModal]);
  const { libraryById } = useAppLibraryViewData();

  const {
    handleCreateLibrary,
    handleRenameLibrary,
    handleDeleteLibrary,
    handleClearLibrarySuccess,
    handleMoveContents,
    handleMoveToLibrary,
    handleMoveLibraryLeft,
    handleMoveLibraryRight,
    handleRenameLibraryClick,
    handleDeleteLibraryClick,
    handleClearLibrary,
    handleCreateContent,
  } = useLibraryHandlers({
    showAppNotice,
    libraryById,
    selectedLibraryId,
    openRenameLibraryModal,
    openDeleteLibraryModal,
    openClearLibraryModal,
    openCreateContentModal,
  });

  // ========================================================================
  // User guide preference
  // ========================================================================

  const { hideUserGuideOnStartup, handleUserGuideModalClose, handleOpenUserGuide, isUserGuideModalOpen } =
    useUserGuidePreference();

  // ========================================================================
  // Inline handlers
  // ========================================================================

  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  const handleSelectLibrary = useCallback(
    (libraryId: string) => {
      const id = parseInt(libraryId, 10);
      setSelectedLibraryId(asLibraryId(id));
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
        useContentDataStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isShift) {
        const resultContentIds = sortedSearchResults.map((r) => r.id);
        selectRangeContentInStores(content.id, resultContentIds, "search-results");
        useContentDataStore.getState().setFocusContentId(content.id);
        return;
      }
      if (isCtrl) {
        toggleCtrlSelectedContentInStores(content.id, "search-results");
        useContentDataStore.getState().setFocusContentId(content.id);
        return;
      }

      toggleSingleContentInStores(content.id, "search-results");
      useContentDataStore.getState().setFocusContentId(content.id);
    },
    [setSelectedLibraryId, sortedSearchResults],
  );

  const handleThemeChange = useCallback((newTheme: ThemeMode) => setTheme(newTheme), [setTheme]);

  const handleWindowBehaviorChange = useCallback(
    (newBehavior: WindowBehavior) => setWindowBehavior(newBehavior),
    [setWindowBehavior],
  );

  const handleLibraryContextMenu = useCallback((_libraryId: string, event: React.MouseEvent) => {
    event.preventDefault();
  }, []);

  const handleGoHome = useCallback(() => {
    setSelectedLibraryId(null);
    setSearchQuery("");
    clearContentSelectionInStores();
  }, [setSelectedLibraryId, setSearchQuery]);

  // ========================================================================
  // Render
  // ========================================================================

  return (
    <AppInitializer isSearchActive={isSearchActive}>
      <ShortcutLayer
        isSearchActive={isSearchActive}
        sortedSearchResults={sortedSearchResults}
        currentLibraryContentIds={currentLibraryContentIds}
        onMoveLibraryLeft={handleMoveLibraryLeft}
        onMoveLibraryRight={handleMoveLibraryRight}
      >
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
                  onMoveToLibrary={handleMoveToLibrary}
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
                    libraryId={asLibraryId(selectedLibraryId ?? 0)}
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
            <ModalManager
              handleCreateLibrary={handleCreateLibrary}
              handleRenameLibrary={handleRenameLibrary}
              handleDeleteLibrary={handleDeleteLibrary}
              handleClearLibrarySuccess={handleClearLibrarySuccess}
              handleMoveContents={handleMoveContents}
              aiEngineConfig={aiEngineConfig}
              handleAiEngineConfigChange={handleAiEngineConfigChange}
              handleValidateAiProvider={handleValidateAiProvider}
              handleUserGuideModalClose={handleUserGuideModalClose}
              hideUserGuideOnStartup={hideUserGuideOnStartup}
              isUserGuideModalOpen={isUserGuideModalOpen}
              handleOpenUserGuide={handleOpenUserGuide}
            />

            {/* Quick Insert & Combo Insert indicators */}
            <InputIndicator locateResult={quickInsert} contents={contents} />
            <ComboIndicator {...comboInsert} />

            <NotificationCenter />
          </div>
        </ErrorBoundary>
      </ShortcutLayer>
    </AppInitializer>
  );
}
