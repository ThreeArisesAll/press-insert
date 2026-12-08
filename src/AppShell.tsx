import React, { Suspense, useMemo } from "react";
import { asLibraryId, type Content, type ContentId } from "./types";
import { LIBRARY_TYPE_CLIPBOARD } from "./constants/library";
import { useAppShellData } from "./hooks/useAppShellData";
import { useAppShellHandlers } from "./hooks/useAppShellHandlers";
import { useLibraryHandlers } from "./hooks/useLibraryHandlers";
import { useShellWidth } from "./hooks/useShellWidth";
import { QuickSettingsBar } from "./components/QuickSettingsBar";
import { useContentUiStore, useLayoutMode, useQuickSettingsBarVisible, useSelectionStore } from "./store";
import { resolveEffectiveLayoutMode } from "./utils/layoutMode";
import { LibraryManagementBar } from "./components/LibraryManagementBar";
import { ContentList } from "./components/ContentList/ContentList";
import { MultiSelectionChordBar } from "./components/MultiSelectionChordBar";
import { NotificationCenter } from "./components";
import { SearchBar } from "./components/SearchBar";
import { EmptyState } from "./components/EmptyState";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CreateContentButton } from "./components/CreateContentButton";
import { InputIndicator } from "./components/InputIndicator";
import { AppInitializer } from "./AppInitializer";
import { ShortcutLayer } from "./ShortcutLayer";
import { ModalManager } from "./ModalManager";

const LazySearchResultsList = React.lazy(() =>
  import("./components/SearchResultsList").then((m) => ({ default: m.SearchResultsList })),
);

export function AppShell() {
  const data = useAppShellData();
  const { shellContainerRef, shellWidth } = useShellWidth();
  const layoutMode = useLayoutMode();
  const effectiveLayoutMode = resolveEffectiveLayoutMode(layoutMode, shellWidth);
  const isSplitSidebarActive = effectiveLayoutMode === "split";
  const quickSettingsBarVisible = useQuickSettingsBarVisible();
  const isSwapModeActive = useContentUiStore((state) => state.sharedSwapContentIds.length > 0);
  const selectedContentIds = useSelectionStore((state) => state.selectedContentIds);
  const selectionScope = useSelectionStore((state) => state.selectionScope);

  const handlers = useAppShellHandlers({
    sortedSearchResults: data.sortedSearchResults,
    setSearchQuery: data.setSearchQuery,
  });

  const {
    handleCreateLibrary,
    handleRenameLibrary,
    handleDeleteLibrary,
    handleClearLibrarySuccess,
    handleTransferToLibrary,
    handleTransferContentIdsToLibrary,
    handleMoveLibraryLeft,
    handleMoveLibraryRight,
    handleRenameLibraryClick,
    handleDeleteLibraryClick,
    handleClearLibrary,
    handleCreateContent,
  } = useLibraryHandlers({
    libraryById: data.libraryById,
    selectedLibraryId: data.selectedLibraryId,
    openRenameLibraryModal: handlers.openRenameLibraryModal,
    openDeleteLibraryModal: handlers.openDeleteLibraryModal,
    openClearLibraryModal: handlers.openClearLibraryModal,
    openCreateContentModal: handlers.openCreateContentModal,
  });

  const isListEmpty = data.isSearchActive ? data.searchResults.length === 0 : data.currentContents.length === 0;
  const activeSelectionScope = data.isSearchActive ? "search-results" : "content-list";
  const activeContentsById = useMemo(() => {
    const source = data.isSearchActive ? data.sortedSearchResults : data.currentContents;
    const map = new Map<ContentId, Content>();
    for (const item of source) {
      map.set(item.id, item);
    }
    return map;
  }, [data.isSearchActive, data.sortedSearchResults, data.currentContents]);
  const showChordBar = !isSwapModeActive && selectionScope === activeSelectionScope && selectedContentIds.length >= 2;

  const libraryBarProps = {
    libraries: data.libraryManagementBarData,
    selectedLibraryId: data.selectedLibraryId?.toString() || "",
    onSelectLibrary: handlers.handleSelectLibrary,
    onCreateLibrary: handlers.openCreateLibraryModal,
    onLibraryContextMenu: handlers.handleLibraryContextMenu,
    onRenameLibrary: handleRenameLibraryClick,
    onDeleteLibrary: handleDeleteLibraryClick,
    onClearLibrary: handleClearLibrary,
    onMoveLibraryLeft: handleMoveLibraryLeft,
    onMoveLibraryRight: handleMoveLibraryRight,
    onTransferToLibrary: handleTransferToLibrary,
    onDropContentsToLibrary: handleTransferContentIdsToLibrary,
    onOpenSettings: handlers.openSettingsCenter,
  };

  const rightWorkspaceContent = (
    <>
      <div className={isSwapModeActive ? "pointer-events-none opacity-40" : undefined}>
        <SearchBar
          availableTags={data.availableSearchTags}
          contentTypes={data.searchContentTypes}
          matchRapidId={data.searchMatchRapidId}
          matchRapidAlias={data.searchMatchRapidAlias}
          matchNote={data.searchMatchNote}
          onClearTags={data.handleClearSearchTags}
          onContentTypesChange={data.setSearchContentTypes}
          onMatchRapidIdChange={data.setSearchMatchRapidId}
          onMatchRapidAliasChange={data.setSearchMatchRapidAlias}
          onMatchNoteChange={data.setSearchMatchNote}
          onQueryChange={data.setSearchQuery}
          onScopeChange={data.setSearchScope}
          onToggleTag={data.handleToggleSearchTag}
          query={data.searchQuery}
          scope={data.searchScope}
          selectedTags={data.selectedSearchTags}
          sortMode={data.contentSortMode}
          sortDirection={data.contentSortDirection}
          onSortModeChange={data.setContentSortMode}
          onSortDirectionChange={data.setContentSortDirection}
          sortDisabled={isListEmpty}
        />
      </div>

      {showChordBar && (
        <MultiSelectionChordBar
          selectedContentIds={selectedContentIds}
          selectionScope={activeSelectionScope}
          contentsById={activeContentsById}
        />
      )}

      {!data.isSearchActive && data.currentContents.length === 0 ?
        <EmptyState
          type={
            (
              data.selectedLibraryId !== null &&
              data.libraryById.get(data.selectedLibraryId)?.library_type === LIBRARY_TYPE_CLIPBOARD
            ) ?
              "no-clipboard-contents"
            : "no-contents"
          }
        />
      : <div
          ref={data.contentListAreaRef}
          data-testid="content-list-area"
          className="flex-1 py-4 pl-4 overflow-hidden relative z-0"
        >
          {data.isSearchActive ?
            <Suspense fallback={null}>
              <LazySearchResultsList
                results={data.sortedSearchResults}
                selectedContentId={data.selectedContentId}
                height={data.contentListHeight}
                showContentItemTooltip={data.contentItemTooltipEnabled}
                aiEngineConfig={data.aiEngineConfig}
                sortMode={data.searchResultsSortMode}
                onSelectResult={handlers.handleSelectSearchResult}
              />
            </Suspense>
          : <ContentList
              contents={data.currentContents}
              libraryId={asLibraryId(data.selectedLibraryId ?? 0)}
              aiEngineConfig={data.aiEngineConfig}
              height={data.contentListHeight}
              isLoading={data.transferState.isLoading}
              errorMessage={data.transferState.errorMessage}
              showContentItemTooltip={data.contentItemTooltipEnabled}
            />
          }
        </div>
      }
    </>
  );

  return (
    <AppInitializer isSearchActive={data.isSearchActive}>
      <ShortcutLayer
        isSearchActive={data.isSearchActive}
        sortedSearchResults={data.sortedSearchResults}
        currentLibraryContentIds={data.currentLibraryContentIds}
        onMoveLibraryLeft={handleMoveLibraryLeft}
        onMoveLibraryRight={handleMoveLibraryRight}
      >
        <ErrorBoundary onGoHome={handlers.handleGoHome} onOpenSettings={handlers.openSettingsCenter}>
          <div
            ref={shellContainerRef}
            data-testid="app-shell-root"
            data-layout-mode={effectiveLayoutMode}
            className="h-screen flex flex-col bg-background overflow-hidden relative"
          >
            {quickSettingsBarVisible && (
              <div className={isSwapModeActive ? "pointer-events-none opacity-40" : undefined}>
                <QuickSettingsBar
                  onUserGuideClick={data.handleOpenUserGuide}
                  onLicenseClick={handlers.openLicenseManager}
                  containerWidth={shellWidth}
                />
              </div>
            )}
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {data.libraries.length === 0 ?
                <EmptyState type="no-libraries" onCreateLibrary={handlers.openCreateLibraryModal} />
              : isSplitSidebarActive ?
                <div
                  data-testid="split-workspace-shell"
                  data-layout-mode="split"
                  className="flex-1 flex flex-row min-h-0 overflow-hidden"
                >
                  <LibraryManagementBar variant="sidebar" {...libraryBarProps} />
                  <div
                    data-testid="split-right-workspace"
                    className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden"
                  >
                    {rightWorkspaceContent}
                  </div>
                </div>
              : <>
                  <div className="px-4 py-3 border-b border-border/20 bg-surface">
                    <LibraryManagementBar variant="horizontal" {...libraryBarProps} />
                  </div>
                  {rightWorkspaceContent}
                </>
              }
            </div>
            <CreateContentButton
              isVisible={data.selectedLibraryId !== null && !isSwapModeActive}
              onCreateContent={handleCreateContent}
            />
            <ModalManager
              handleCreateLibrary={handleCreateLibrary}
              handleRenameLibrary={handleRenameLibrary}
              handleDeleteLibrary={handleDeleteLibrary}
              handleClearLibrarySuccess={handleClearLibrarySuccess}
              handleUserGuideModalClose={data.handleUserGuideModalClose}
              hideUserGuideOnStartup={data.hideUserGuideOnStartup}
              isUserGuideModalOpen={data.isUserGuideModalOpen}
              handleOpenUserGuide={data.handleOpenUserGuide}
            />
            <InputIndicator {...data.quickInsert} />
            <NotificationCenter />
          </div>
        </ErrorBoundary>
      </ShortcutLayer>
    </AppInitializer>
  );
}
