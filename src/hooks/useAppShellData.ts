import { useMemo } from "react";
import {
  useAppLibraryViewData,
  useContentItemTooltipEnabled,
  useContentSortDirection,
  useContentSortMode,
  useContentUiStore,
  useUIActions,
} from "../store";
import { useLibraryStore } from "../store/useLibraryStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useAppNotice } from "./useAppNotice";
import { useContentSearch } from "./useContentSearch";
import { useQuickInsert } from "./useQuickInsert";
import { useAiEngineConfig } from "./useAiEngineConfig";
import { useContentListHeight } from "./useContentListHeight";
import { useUserGuidePreference } from "./useUserGuidePreference";
import { sortContentsForDisplay } from "../utils/contentReorder";

export function useAppShellData() {
  const libraries = useLibraryStore((state) => state.libraries);
  const contents = useContentDataStore((state) => state.contents);
  const { currentContents, libraryListData, libraryById } = useAppLibraryViewData();
  const moveState = useContentUiStore((state) => state.moveState);
  const selectedContentId = useContentDataStore((state) => state.selectedContentId);

  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const contentSortMode = useContentSortMode();
  const contentSortDirection = useContentSortDirection();
  const { setContentSortMode, setContentSortDirection } = useUIActions();

  const showAppNotice = useAppNotice();

  const { aiEngineConfig } = useAiEngineConfig();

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

  const { contentListAreaRef, contentListHeight } = useContentListHeight();

  const currentLibraryContentIds = useMemo(() => currentContents.map((c) => c.id), [currentContents]);

  const quickInsert = useQuickInsert({
    onInsertError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  const { hideUserGuideOnStartup, handleUserGuideModalClose, handleOpenUserGuide, isUserGuideModalOpen } =
    useUserGuidePreference();

  return {
    aiEngineConfig,
    availableSearchTags,
    contentItemTooltipEnabled,
    contentListAreaRef,
    contentListHeight,
    contentSortDirection,
    contentSortMode,
    contents,
    currentContents,
    currentLibraryContentIds,
    handleClearSearchTags,
    handleOpenUserGuide,
    handleToggleSearchTag,
    handleUserGuideModalClose,
    hideUserGuideOnStartup,
    isSearchActive,
    isUserGuideModalOpen,
    libraries,
    libraryById,
    libraryListData,
    moveState,
    quickInsert,
    searchContentTypes,
    searchMatchRapidId,
    searchQuery,
    searchResults,
    searchResultsSortMode,
    searchScope,
    selectedContentId,
    selectedLibraryId,
    selectedSearchTags,
    setContentSortDirection,
    setContentSortMode,
    setSearchContentTypes,
    setSearchMatchRapidId,
    setSearchQuery,
    setSearchScope,
    showAppNotice,
    sortedSearchResults,
  };
}
