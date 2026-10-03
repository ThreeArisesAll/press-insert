import React, { Suspense } from "react";
import { asLibraryId } from "./types";
import { LIBRARY_TYPE_CLIPBOARD } from "./constants/library";
import { useAppShellData } from "./hooks/useAppShellData";
import { useAppShellHandlers } from "./hooks/useAppShellHandlers";
import { useLibraryHandlers } from "./hooks/useLibraryHandlers";
import { QuickSettingsBar } from "./components/QuickSettingsBar";
import { useContentUiStore, useQuickSettingsBarVisible } from "./store";
import { LibraryManagementBar } from "./components/LibraryManagementBar";
import { ContentList } from "./components/ContentList/ContentList";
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
  const quickSettingsBarVisible = useQuickSettingsBarVisible();
  const isSwapModeActive = useContentUiStore((state) => state.sharedSwapContentIds.length > 0);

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
          <div className="h-screen flex flex-col bg-background overflow-hidden relative">
            {quickSettingsBarVisible && (
              <div className={isSwapModeActive ? "pointer-events-none opacity-40" : undefined}>
                <QuickSettingsBar
                  onUserGuideClick={data.handleOpenUserGuide}
                  onLicenseClick={handlers.openLicenseManager}
                />
              </div>
            )}
            <div className="flex-1 flex flex-col overflow-hidden">
              {data.libraries.length === 0 ?
                <EmptyState type="no-libraries" onCreateLibrary={handlers.openCreateLibraryModal} />
              : <>
                  <div className="px-4 py-3 border-b border-border/20 bg-surface">
                    <LibraryManagementBar
                      libraries={data.libraryManagementBarData}
                      selectedLibraryId={data.selectedLibraryId?.toString() || ""}
                      onSelectLibrary={handlers.handleSelectLibrary}
                      onCreateLibrary={handlers.openCreateLibraryModal}
                      onLibraryContextMenu={handlers.handleLibraryContextMenu}
                      onRenameLibrary={handleRenameLibraryClick}
                      onDeleteLibrary={handleDeleteLibraryClick}
                      onClearLibrary={handleClearLibrary}
                      onMoveLibraryLeft={handleMoveLibraryLeft}
                      onMoveLibraryRight={handleMoveLibraryRight}
                      onTransferToLibrary={handleTransferToLibrary}
                      onOpenSettings={handlers.openSettingsCenter}
                    />
                  </div>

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
              }
            </div>
            <CreateContentButton
              isVisible={data.selectedLibraryId !== null && !isSwapModeActive}
              onCreateContent={handleCreateContent}
            />
            <ModalManager
              aiEngineConfig={data.aiEngineConfig}
              aiConfigPersistence={data.aiConfigPersistence}
              isAiEngineConfigLoaded={data.isAiEngineConfigLoaded}
              handleAiEngineConfigChange={data.handleAiEngineConfigChange}
              handleValidateAiProvider={data.handleValidateAiProvider}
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
