/**
 * AppShell — UI rendering component
 *
 * Receives all data and handlers as props and renders the Press Insert
 * main layout: NavBar + LibraryList + SearchPanel + ContentList +
 * Quick/Combo indicators + modal stack.
 *
 * The orchestrator (App.tsx) is responsible for extracting data from
 * stores and defining handlers. This component is purely presentational
 * with respect to the data shape; it is itself headless in the sense
 * that it never reaches into the stores directly.
 */

import { Suspense, lazy } from "react";
import type {
  Content,
  ThemeMode,
  WindowBehavior,
  AiEngineConfig,
  AiProviderConfig,
  AiValidateProviderResult,
} from "./types";
import type { LibraryListDataItem } from "./store/useAppStore";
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
import type { LocateResult } from "./hooks/useQuickInsert";
import type { ComboState } from "./store/useComboStore";
import type { SearchContentType, SearchResultsSortMode, SearchScope } from "./utils/contentSearch";
import type { SortMode, SortDirection } from "./utils/contentReorder";
import type { PasteHotkeyMode } from "./types";

// Lazy-loaded modal components (kept local to AppShell since the orchestrator
// no longer needs to reference them by name).
const LazyCreateLibraryModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.CreateLibraryModal })),
);
const LazyRenameLibraryModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.RenameLibraryModal })),
);
const LazyDeleteLibraryModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.DeleteLibraryModal })),
);
const LazyClearLibraryModal = lazy(() => import("./components/modals").then((m) => ({ default: m.ClearLibraryModal })));
const LazyLibraryImportExportWizardModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.LibraryImportExportWizardModal })),
);
const LazySettingsCenterModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.SettingsCenterModal })),
);
const LazyCreateContentModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.CreateContentModal })),
);
const LazyEditContentModal = lazy(() => import("./components/modals").then((m) => ({ default: m.EditContentModal })));
const LazyDeleteContentModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.DeleteContentModal })),
);
const LazyMoveContentModal = lazy(() => import("./components/modals").then((m) => ({ default: m.MoveContentModal })));
const LazyTemplateVariablesModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.TemplateVariablesModal })),
);
const LazyFullTextEditorModal = lazy(() =>
  import("./components/modals").then((m) => ({ default: m.FullTextEditorModal })),
);
const LazySearchResultsList = lazy(() =>
  import("./components/SearchResultsList").then((m) => ({ default: m.SearchResultsList })),
);
const LazyUserGuideModal = lazy(() =>
  import("./components/modals/UserGuideModal").then((m) => ({ default: m.UserGuideModal })),
);

export interface LibraryListDisplay {
  libraries: LibraryListDataItem[];
  // The orchestrator passes pre-formatted list data; AppShell does not
  // reshape it.
}

export interface ComboInsertData {
  comboState: ComboState;
  selectedIds: number[];
  previewText: string;
  error: string | null;
  isInserting: boolean;
  imageCount: number;
  currentIdBuffer: string;
  cancel: () => void;
}

export type QuickInsertData = LocateResult & { cancel: () => void };

export interface AppShellProps {
  // Theme + UI preferences
  theme: ThemeMode;
  windowBehavior: WindowBehavior;
  isPro: boolean;
  autoAppendComboSpace: boolean;
  contentItemTooltipEnabled: boolean;
  soundEnabled: boolean;
  onThemeChange: (theme: ThemeMode) => void;
  onWindowBehaviorChange: (behavior: WindowBehavior) => void;
  onToggleAutoAppendComboSpace: () => void;
  onToggleContentItemTooltip: () => void;
  onToggleSoundEnabled: () => void;
  onUserGuideClick: () => void;
  onLicenseClick: () => void;
  onOpenSettings: () => void;

  // Library list state
  libraryListData: LibraryListDataItem[];
  librariesCount: number;
  selectedLibraryId: number | null;
  onSelectLibrary: (libraryId: string) => void;
  onCreateLibrary: () => void;
  onLibraryContextMenu: (libraryId: string, event: React.MouseEvent) => void;
  onRenameLibrary: (libraryId: string) => void;
  onDeleteLibrary: (libraryId: string) => void;
  onClearLibrary: () => void;
  onMoveLibraryLeft: (libraryId: string) => void;
  onMoveLibraryRight: (libraryId: string) => void;
  onMoveToLibrary: (libraryId: string) => void;

  // Search state
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  searchScope: SearchScope;
  onSearchScopeChange: (scope: SearchScope) => void;
  searchContentTypes: SearchContentType[];
  onSearchContentTypesChange: (types: SearchContentType[]) => void;
  searchMatchRapidId: boolean;
  onSearchMatchRapidIdChange: (match: boolean) => void;
  availableSearchTags: string[];
  selectedSearchTags: string[];
  onToggleSearchTag: (tag: string) => void;
  onClearSearchTags: () => void;
  isSearchActive: boolean;
  searchResultsCount: number;

  // Sort state
  contentSortMode: SortMode;
  onContentSortModeChange: (mode: SortMode) => void;
  contentSortDirection: SortDirection;
  onContentSortDirectionChange: (direction: SortDirection) => void;

  // Content list
  currentContents: Content[];
  contentListHeight: number;
  contentListAreaRef: React.RefObject<HTMLDivElement | null>;
  selectedContentId: number | null;
  isMoveLoading: boolean;
  moveErrorMessage: string | null;
  sortedSearchResults: Content[];
  aiEngineConfig: AiEngineConfig;
  searchResultsSortMode: SearchResultsSortMode;
  onSelectSearchResult: (content: Content, options?: { ctrlKey?: boolean; shiftKey?: boolean }) => void;
  onCreateContent: () => void;

  // Modal state + handlers (keyed by modal)
  isSettingsCenterOpen: boolean;
  closeSettingsCenter: () => void;
  launchAtStartupEnabled: boolean;
  isLaunchAtStartupAvailable: boolean;
  onToggleLaunchAtStartup: () => void;
  pasteHotkeyMode: PasteHotkeyMode;
  onPasteHotkeyModeChange: (mode: PasteHotkeyMode) => void;
  onOpenImportExportWizard: () => void;
  onValidateAiProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
  onAiEngineConfigChange: (config: AiEngineConfig) => void;
  onOpenUserGuide: () => void;
  onOpenLicenseManager: () => void;
  isLicenseManagerOpen: boolean;
  closeLicenseManager: () => void;
  isUserGuideModalOpen: boolean;
  onUserGuideModalClose: (hideOnStartup: boolean) => void;
  onCreateLibraryFromUserGuide: () => void;
  hideUserGuideOnStartup: boolean;
  isCreateLibraryModalOpen: boolean;
  closeCreateLibraryModal: () => void;
  onCreateLibrarySubmit: (name: string) => Promise<void>;
  customLibraryCount: number;
  isRenameLibraryModalOpen: boolean;
  closeRenameLibraryModal: () => void;
  renamingLibraryId: number | null;
  renamingLibraryName: string;
  onRenameLibrarySubmit: (libraryId: string, name: string) => Promise<void>;
  isDeleteLibraryModalOpen: boolean;
  closeDeleteLibraryModal: () => void;
  deletingLibraryId: number | null;
  deletingLibraryName: string;
  isDeletingClipboardHistory: boolean;
  deletingLibraryContentCount: number;
  onDeleteLibrarySubmit: (libraryId: string) => Promise<void>;
  isClearLibraryModalOpen: boolean;
  closeClearLibraryModal: () => void;
  currentClearLibraryId: number;
  currentClearLibraryName: string;
  currentClearLibraryContentCount: number;
  onClearLibrarySuccess: () => void;
  isImportExportWizardOpen: boolean;
  closeImportExportWizard: () => void;
  onImportFinished: () => void | Promise<void>;
  isCreateContentModalOpen: boolean;
  isEditContentModalOpen: boolean;
  isDeleteContentModalOpen: boolean;
  isMoveContentModalOpen: boolean;
  onMoveContents: (contentIds: number[], toLibraryId: number) => Promise<void>;
  isTemplateVariablesModalOpen: boolean;
  isFullTextEditorModalOpen: boolean;
  onGoHome: () => void;

  // Quick + combo insert indicators
  quickInsert: QuickInsertData;
  comboInsert: ComboInsertData;
  contents: Content[];
}

export function AppShell(props: AppShellProps) {
  const {
    theme,
    windowBehavior,
    isPro,
    autoAppendComboSpace,
    contentItemTooltipEnabled,
    soundEnabled,
    onThemeChange,
    onWindowBehaviorChange,
    onToggleAutoAppendComboSpace,
    onToggleContentItemTooltip,
    onToggleSoundEnabled,
    onUserGuideClick,
    onLicenseClick,
    onOpenSettings,
    libraryListData,
    librariesCount,
    selectedLibraryId,
    onSelectLibrary,
    onCreateLibrary,
    onLibraryContextMenu,
    onRenameLibrary,
    onDeleteLibrary,
    onClearLibrary,
    onMoveLibraryLeft,
    onMoveLibraryRight,
    onMoveToLibrary,
    searchQuery,
    onSearchQueryChange,
    searchScope,
    onSearchScopeChange,
    searchContentTypes,
    onSearchContentTypesChange,
    searchMatchRapidId,
    onSearchMatchRapidIdChange,
    availableSearchTags,
    selectedSearchTags,
    onToggleSearchTag,
    onClearSearchTags,
    isSearchActive,
    searchResultsCount,
    contentSortMode,
    onContentSortModeChange,
    contentSortDirection,
    onContentSortDirectionChange,
    currentContents,
    contentListHeight,
    contentListAreaRef,
    selectedContentId,
    isMoveLoading,
    moveErrorMessage,
    sortedSearchResults,
    aiEngineConfig,
    searchResultsSortMode,
    onSelectSearchResult,
    onCreateContent,
    isSettingsCenterOpen,
    closeSettingsCenter,
    launchAtStartupEnabled,
    isLaunchAtStartupAvailable,
    onToggleLaunchAtStartup,
    pasteHotkeyMode,
    onPasteHotkeyModeChange,
    onOpenImportExportWizard,
    onValidateAiProvider,
    onAiEngineConfigChange,
    onOpenUserGuide,
    onOpenLicenseManager,
    isLicenseManagerOpen,
    closeLicenseManager,
    isUserGuideModalOpen,
    onUserGuideModalClose,
    onCreateLibraryFromUserGuide,
    hideUserGuideOnStartup,
    isCreateLibraryModalOpen,
    closeCreateLibraryModal,
    onCreateLibrarySubmit,
    customLibraryCount,
    isRenameLibraryModalOpen,
    closeRenameLibraryModal,
    renamingLibraryId,
    renamingLibraryName,
    onRenameLibrarySubmit,
    isDeleteLibraryModalOpen,
    closeDeleteLibraryModal,
    deletingLibraryId,
    deletingLibraryName,
    isDeletingClipboardHistory,
    deletingLibraryContentCount,
    onDeleteLibrarySubmit,
    isClearLibraryModalOpen,
    closeClearLibraryModal,
    currentClearLibraryId,
    currentClearLibraryName,
    currentClearLibraryContentCount,
    onClearLibrarySuccess,
    isImportExportWizardOpen,
    closeImportExportWizard,
    onImportFinished,
    isCreateContentModalOpen,
    isEditContentModalOpen,
    isDeleteContentModalOpen,
    isMoveContentModalOpen,
    onMoveContents,
    isTemplateVariablesModalOpen,
    isFullTextEditorModalOpen,
    onGoHome,
    quickInsert,
    comboInsert,
    contents,
  } = props;

  return (
    <ErrorBoundary onGoHome={onGoHome} onOpenSettings={onOpenSettings}>
      <div className="h-screen flex flex-col bg-background overflow-hidden relative">
        {/* Navigation bar */}
        <NavBar
          theme={theme}
          windowBehavior={windowBehavior}
          autoAppendComboSpace={autoAppendComboSpace}
          contentItemTooltipEnabled={contentItemTooltipEnabled}
          soundEnabled={soundEnabled}
          isPro={isPro}
          onThemeChange={onThemeChange}
          onWindowBehaviorChange={onWindowBehaviorChange}
          onToggleAutoAppendComboSpace={onToggleAutoAppendComboSpace}
          onToggleContentItemTooltip={onToggleContentItemTooltip}
          onToggleSoundEnabled={onToggleSoundEnabled}
          onUserGuideClick={onUserGuideClick}
          onLicenseClick={onLicenseClick}
          onOpenSettings={onOpenSettings}
        />

        {/* Main content area */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Library list */}
          <div className="px-4 py-3 border-b border-border/20 bg-surface">
            <LibraryList
              libraries={libraryListData}
              selectedLibraryId={selectedLibraryId?.toString() || ""}
              onSelectLibrary={onSelectLibrary}
              onCreateLibrary={onCreateLibrary}
              onLibraryContextMenu={onLibraryContextMenu}
              onRenameLibrary={onRenameLibrary}
              onDeleteLibrary={onDeleteLibrary}
              onClearLibrary={onClearLibrary}
              onMoveLibraryLeft={onMoveLibraryLeft}
              onMoveLibraryRight={onMoveLibraryRight}
              onMoveToLibrary={onMoveToLibrary}
            />
          </div>

          {/* Search panel */}
          <SearchPanel
            query={searchQuery}
            onQueryChange={onSearchQueryChange}
            scope={searchScope}
            onScopeChange={onSearchScopeChange}
            contentTypes={searchContentTypes}
            onContentTypesChange={onSearchContentTypesChange}
            matchRapidId={searchMatchRapidId}
            onMatchRapidIdChange={onSearchMatchRapidIdChange}
            availableTags={availableSearchTags}
            selectedTags={selectedSearchTags}
            onToggleTag={onToggleSearchTag}
            onClearTags={onClearSearchTags}
            isSearchActive={isSearchActive}
            resultCount={searchResultsCount}
            rightSlot={
              <div className="flex items-center">
                <SortModeSelector
                  sortMode={contentSortMode}
                  onChange={onContentSortModeChange}
                  disabled={isSearchActive ? searchResultsCount === 0 : currentContents.length === 0}
                />
                <SortDirectionToggle
                  direction={contentSortDirection}
                  onChange={onContentSortDirectionChange}
                  disabled={
                    (isSearchActive ? searchResultsCount === 0 : currentContents.length === 0) ||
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
            {librariesCount === 0 ?
              <EmptyState type="no-libraries" onCreateLibrary={onCreateLibrary} />
            : isSearchActive ?
              <Suspense fallback={null}>
                <LazySearchResultsList
                  results={sortedSearchResults}
                  selectedContentId={selectedContentId}
                  height={contentListHeight}
                  showContentItemTooltip={contentItemTooltipEnabled}
                  aiEngineConfig={aiEngineConfig}
                  sortMode={searchResultsSortMode}
                  onSelectResult={onSelectSearchResult}
                />
              </Suspense>
            : currentContents.length === 0 ?
              <EmptyState type="no-contents" />
            : <ContentList
                contents={currentContents}
                libraryId={selectedLibraryId || 0}
                aiEngineConfig={aiEngineConfig}
                height={contentListHeight}
                isLoading={isMoveLoading}
                errorMessage={moveErrorMessage}
                showContentItemTooltip={contentItemTooltipEnabled}
              />
            }
          </div>
        </div>

        {/* Floating create content button */}
        <CreateContentButton isVisible={selectedLibraryId !== null} onCreateContent={onCreateContent} />

        {/* Modals */}
        <Suspense fallback={null}>
          {isSettingsCenterOpen && (
            <LazySettingsCenterModal
              isOpen={isSettingsCenterOpen}
              onClose={closeSettingsCenter}
              autoAppendComboSpace={autoAppendComboSpace}
              onToggleAutoAppendComboSpace={onToggleAutoAppendComboSpace}
              launchAtStartupEnabled={launchAtStartupEnabled}
              isLaunchAtStartupAvailable={isLaunchAtStartupAvailable}
              onToggleLaunchAtStartup={onToggleLaunchAtStartup}
              windowBehavior={windowBehavior}
              onWindowBehaviorChange={onWindowBehaviorChange}
              pasteHotkeyMode={pasteHotkeyMode}
              onPasteHotkeyModeChange={onPasteHotkeyModeChange}
              contentItemTooltipEnabled={contentItemTooltipEnabled}
              onToggleContentItemTooltip={onToggleContentItemTooltip}
              soundEnabled={soundEnabled}
              onToggleSoundEnabled={onToggleSoundEnabled}
              theme={theme}
              onThemeChange={onThemeChange}
              onOpenImportExportWizard={onOpenImportExportWizard}
              onOpenUserGuide={onOpenUserGuide}
              onOpenLicenseManager={onOpenLicenseManager}
              isPro={isPro}
              aiEngineConfig={aiEngineConfig}
              onAiEngineConfigChange={onAiEngineConfigChange}
              onValidateAiProvider={onValidateAiProvider}
            />
          )}

          {isLicenseManagerOpen && <LicenseManager onClose={closeLicenseManager} />}

          {isUserGuideModalOpen && (
            <LazyUserGuideModal
              isOpen={isUserGuideModalOpen}
              onClose={onUserGuideModalClose}
              onCreateLibrary={onCreateLibraryFromUserGuide}
              defaultHideOnStartup={hideUserGuideOnStartup}
            />
          )}

          {isCreateLibraryModalOpen && (
            <LazyCreateLibraryModal
              isOpen={isCreateLibraryModalOpen}
              onClose={closeCreateLibraryModal}
              onCreateLibrary={onCreateLibrarySubmit}
              customLibraryCount={customLibraryCount}
              isProUser={isPro}
            />
          )}

          {isRenameLibraryModalOpen && (
            <LazyRenameLibraryModal
              isOpen={isRenameLibraryModalOpen}
              onClose={closeRenameLibraryModal}
              onRenameLibrary={onRenameLibrarySubmit}
              libraryId={renamingLibraryId?.toString() || ""}
              libraryName={renamingLibraryName}
            />
          )}

          {isDeleteLibraryModalOpen && (
            <LazyDeleteLibraryModal
              isOpen={isDeleteLibraryModalOpen}
              onClose={closeDeleteLibraryModal}
              onDeleteLibrary={onDeleteLibrarySubmit}
              libraryId={deletingLibraryId?.toString() || ""}
              libraryName={deletingLibraryName}
              isClipboardHistory={isDeletingClipboardHistory}
              contentCount={deletingLibraryContentCount}
            />
          )}

          {isClearLibraryModalOpen && (
            <LazyClearLibraryModal
              isOpen={isClearLibraryModalOpen}
              onClose={closeClearLibraryModal}
              libraryId={currentClearLibraryId}
              libraryName={currentClearLibraryName}
              contentCount={currentClearLibraryContentCount}
              onSuccess={onClearLibrarySuccess}
            />
          )}

          {isImportExportWizardOpen && (
            <LazyLibraryImportExportWizardModal
              isOpen={isImportExportWizardOpen}
              onClose={closeImportExportWizard}
              onImportFinished={onImportFinished}
              isProUser={isPro}
            />
          )}

          {isCreateContentModalOpen && <LazyCreateContentModal />}
          {isEditContentModalOpen && <LazyEditContentModal />}
          {isDeleteContentModalOpen && <LazyDeleteContentModal />}
          {isMoveContentModalOpen && <LazyMoveContentModal onMoveContent={onMoveContents} />}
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
