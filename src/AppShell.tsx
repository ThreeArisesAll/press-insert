/**
 * AppShell — self-sufficient UI component
 *
 * Reads store state directly via hooks, defines handlers, and renders the
 * PressInsert main layout: QuickSettingsBar + LibraryList + SearchPanel + ContentList +
 * Quick/Combo indicators + modal stack.
 *
 * Initialization side effects are delegated to AppInitializer, keyboard
 * shortcuts to ShortcutLayer, and modal rendering to ModalManager.
 */

import React, { Suspense } from "react";
import { asLibraryId } from "./types";
import { LIBRARY_TYPE_CLIPBOARD } from "./constants/library";
import { useAppShellData } from "./hooks/useAppShellData";
import { useAppShellHandlers } from "./hooks/useAppShellHandlers";
import { useLibraryHandlers } from "./hooks/useLibraryHandlers";
import { QuickSettingsBar } from "./components/QuickSettingsBar";
import { useQuickSettingsBarVisible } from "./store";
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

const LazySearchResultsList = React.lazy(() =>
  import("./components/SearchResultsList").then((m) => ({ default: m.SearchResultsList })),
);

export function AppShell() {
  // ── Data & search ──────────────────────────────────────────────────────────

  const data = useAppShellData();
  const quickSettingsBarVisible = useQuickSettingsBarVisible();

  const handlers = useAppShellHandlers({
    sortedSearchResults: data.sortedSearchResults,
    setSearchQuery: data.setSearchQuery,
  });

  // ── Library CRUD handlers (depend on modal openers) ────────────────────────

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
    showAppNotice: data.showAppNotice,
    libraryById: data.libraryById,
    selectedLibraryId: data.selectedLibraryId,
    openRenameLibraryModal: handlers.openRenameLibraryModal,
    openDeleteLibraryModal: handlers.openDeleteLibraryModal,
    openClearLibraryModal: handlers.openClearLibraryModal,
    openCreateContentModal: handlers.openCreateContentModal,
  });

  // ── Render ─────────────────────────────────────────────────────────────────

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
            {/* Quick settings bar */}
            {quickSettingsBarVisible && (
              <QuickSettingsBar
                onUserGuideClick={data.handleOpenUserGuide}
                onLicenseClick={handlers.openLicenseManager}
              />
            )}

            {/* Main content area */}
            <div className="flex-1 flex flex-col overflow-hidden">
              {data.libraries.length === 0 ?
                <EmptyState type="no-libraries" onCreateLibrary={handlers.openCreateLibraryModal} />
              : <>
                  {/* Library list */}
                  <div className="px-4 py-3 border-b border-border/20 bg-surface">
                    <LibraryList
                      libraries={data.libraryListData}
                      selectedLibraryId={data.selectedLibraryId?.toString() || ""}
                      onSelectLibrary={handlers.handleSelectLibrary}
                      onCreateLibrary={handlers.openCreateLibraryModal}
                      onLibraryContextMenu={handlers.handleLibraryContextMenu}
                      onRenameLibrary={handleRenameLibraryClick}
                      onDeleteLibrary={handleDeleteLibraryClick}
                      onClearLibrary={handleClearLibrary}
                      onMoveLibraryLeft={handleMoveLibraryLeft}
                      onMoveLibraryRight={handleMoveLibraryRight}
                      onMoveToLibrary={handleMoveToLibrary}
                      onOpenSettings={handlers.openSettingsCenter}
                    />
                  </div>

                  {/* Search panel */}
                  <SearchPanel
                    availableTags={data.availableSearchTags}
                    contentTypes={data.searchContentTypes}
                    matchRapidId={data.searchMatchRapidId}
                    onClearTags={data.handleClearSearchTags}
                    onContentTypesChange={data.setSearchContentTypes}
                    onMatchRapidIdChange={data.setSearchMatchRapidId}
                    onQueryChange={data.setSearchQuery}
                    onScopeChange={data.setSearchScope}
                    onToggleTag={data.handleToggleSearchTag}
                    query={data.searchQuery}
                    scope={data.searchScope}
                    selectedTags={data.selectedSearchTags}
                    rightSlot={
                      <div className="flex items-center">
                        <SortModeSelector
                          sortMode={data.contentSortMode}
                          onChange={data.setContentSortMode}
                          disabled={
                            data.isSearchActive ? data.searchResults.length === 0 : data.currentContents.length === 0
                          }
                        />
                        <SortDirectionToggle
                          direction={data.contentSortDirection}
                          onChange={data.setContentSortDirection}
                          disabled={
                            (data.isSearchActive ?
                              data.searchResults.length === 0
                            : data.currentContents.length === 0) || data.contentSortMode === "manual"
                          }
                        />
                      </div>
                    }
                  />

                  {/* Content list area */}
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
                          isLoading={data.moveState.isLoading}
                          errorMessage={data.moveState.errorMessage}
                          showContentItemTooltip={data.contentItemTooltipEnabled}
                        />
                      }
                    </div>
                  }
                </>
              }
            </div>

            {/* Floating create content button */}
            <CreateContentButton isVisible={data.selectedLibraryId !== null} onCreateContent={handleCreateContent} />

            {/* Modals */}
            <ModalManager
              handleCreateLibrary={handleCreateLibrary}
              handleRenameLibrary={handleRenameLibrary}
              handleDeleteLibrary={handleDeleteLibrary}
              handleClearLibrarySuccess={handleClearLibrarySuccess}
              handleMoveContents={handleMoveContents}
              handleUserGuideModalClose={data.handleUserGuideModalClose}
              hideUserGuideOnStartup={data.hideUserGuideOnStartup}
              isUserGuideModalOpen={data.isUserGuideModalOpen}
              handleOpenUserGuide={data.handleOpenUserGuide}
            />

            {/* Quick Insert & Combo Insert indicators */}
            <InputIndicator locateResult={data.quickInsert} contents={data.contents} />
            <ComboIndicator {...data.comboInsert} />

            <NotificationCenter />
          </div>
        </ErrorBoundary>
      </ShortcutLayer>
    </AppInitializer>
  );
}
