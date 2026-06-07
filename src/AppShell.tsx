/**
 * AppShell — self-sufficient UI component
 *
 * Reads store state directly via hooks, defines handlers, and renders the
 * Press Insert main layout: NavBar + LibraryList + SearchPanel + ContentList +
 * Quick/Combo indicators + modal stack.
 *
 * Previously App.tsx extracted all store data and passed ~80 props here.
 * Now AppShell owns its data dependencies, making the prop surface minimal
 * and keeping data access co-located with the UI that consumes it.
 */

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Content, ThemeMode, WindowBehavior } from "./types";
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
  useTemplateVariablesStore,
  applyThemeToDocument,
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
import { hasTauriEventBridge } from "./utils/tauriEnvironment";
import { handleDirectInsertTemplateValuesRequest } from "./utils/directInsertTemplateBridge";
import { playSound } from "./utils/sound";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "./utils/contentListLayout";
import { useContentSearch } from "./hooks/useContentSearch";
import { useQuickInsert } from "./hooks/useQuickInsert";
import { useComboInsert } from "./hooks/useComboInsert";
import { useAiEngineConfig } from "./hooks/useAiEngineConfig";
import { useDesktopSettings } from "./hooks/useDesktopSettings";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { useUserGuidePreference } from "./hooks/useUserGuidePreference";
import { useQuickInsertKeyHandler } from "./hooks/useQuickInsertKeyHandler";
import { useWindowBehaviorSync } from "./hooks/useWindowBehaviorSync";
import { useInsertTimingLog } from "./hooks/useInsertTimingLog";
import { useTauriEventListener } from "./hooks/useTauriEventListener";
import { useLibraryHandlers } from "./hooks/useLibraryHandlers";
import { useEscKeyInterceptor } from "./hooks/useEscKeyInterceptor";
import { useGlobalAppShortcuts } from "./hooks/useGlobalAppShortcuts";
import { NavBar } from "./components/NavBar";
import { LibraryList } from "./components/LibraryList";
import { ContentList } from "./components/ContentList";
import { LicenseManager, NotificationCenter } from "./components";
import { SearchPanel } from "./components/SearchPanel";
import { SortModeSelector } from "./components/ContentList/SortModeSelector";
import { SortDirectionToggle } from "./components/ContentList/SortDirectionToggle";
import { EmptyState } from "./components/EmptyState";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CreateContentButton } from "./components/CreateContentButton";
import { InputIndicator } from "./components/InputIndicator";
import { ComboIndicator } from "./components/ComboIndicator";

// Lazy-loaded modal components
const LazyCreateLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.CreateLibraryModal })),
);
const LazyRenameLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.RenameLibraryModal })),
);
const LazyDeleteLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.DeleteLibraryModal })),
);
const LazyClearLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.ClearLibraryModal })),
);
const LazyLibraryImportExportWizardModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.LibraryImportExportWizardModal })),
);
const LazySettingsCenterModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.SettingsCenterModal })),
);
const LazyCreateContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.CreateContentModal })),
);
const LazyEditContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.EditContentModal })),
);
const LazyDeleteContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.DeleteContentModal })),
);
const LazyMoveContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.MoveContentModal })),
);
const LazyTemplateVariablesModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.TemplateVariablesModal })),
);
const LazyFullTextEditorModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.FullTextEditorModal })),
);
const LazySearchResultsList = React.lazy(() =>
  import("./components/SearchResultsList").then((m) => ({ default: m.SearchResultsList })),
);
const LazyUserGuideModal = React.lazy(() =>
  import("./components/modals/UserGuideModal").then((m) => ({ default: m.UserGuideModal })),
);

export function AppShell() {
  // ========================================================================
  // Domain Data — read directly from sub-stores
  // ========================================================================

  const libraries = useLibraryStore((state) => state.libraries);
  const contents = useContentDataStore((state) => state.contents);
  const { contentCountByLibrary, currentContents, customLibraryCount, libraryById, libraryListData } =
    useAppLibraryViewData();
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
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const clearOrderedSelection = useSelectionStore((state) => state.clearSelection);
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
  const setSelectedLibraryId = useLibraryStore((state) => state.setSelectedLibraryId);

  // ========================================================================
  // Modal Store — read directly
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

  const enqueueNotification = useNotificationStore((state) => state.enqueue);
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
  // Library Handlers
  // ========================================================================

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
  // Selection scope sync
  // ========================================================================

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

  // ========================================================================
  // Tauri event listeners
  // ========================================================================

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
        console.error("[AppShell] Failed to listen for pi://lookup_failed:", error);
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
        console.error("[AppShell] Failed to listen for pi://template_values_requested:", error);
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
        console.error("[AppShell] Failed to listen for pi://insert_success:", error);
      },
    },
  );

  // ========================================================================
  // Inline handlers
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
  // Keyboard shortcuts (headless)
  // ========================================================================

  useEscKeyInterceptor();
  useGlobalAppShortcuts({
    isLicenseManagerOpen,
    openCreateLibraryModal,
    openCreateContentModal,
    closeLicenseManager,
    isSearchActive,
    sortedSearchResults,
    currentLibraryContentIds,
    onMoveLibraryLeft: handleMoveLibraryLeft,
    onMoveLibraryRight: handleMoveLibraryRight,
  });

  // ========================================================================
  // Render
  // ========================================================================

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
        <InputIndicator locateResult={quickInsert} contents={contents} />
        <ComboIndicator {...comboInsert} />

        <NotificationCenter />
      </div>
    </ErrorBoundary>
  );
}
