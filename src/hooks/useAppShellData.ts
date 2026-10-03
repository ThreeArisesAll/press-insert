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
import { useNotificationStore } from "../store";
import { useContentSearch } from "./useContentSearch";
import { useQuickInsert } from "./useQuickInsert";
import { useAiEngineConfig } from "./useAiEngineConfig";
import { useContentListHeight } from "./useContentListHeight";
import { useUserGuidePreference } from "./useUserGuidePreference";
import { sortContentsForDisplay } from "../utils/contentReorder";
import { errorMessage } from "../utils/errors";

export function useAppShellData() {
  const libraries = useLibraryStore((state) => state.libraries);
  const contents = useContentDataStore((state) => state.contents);
  const { currentContents, libraryManagementBarData, libraryById } = useAppLibraryViewData();
  const transferState = useContentUiStore((state) => state.transferState);
  const selectedContentId = useContentDataStore((state) => state.selectedContentId);

  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const contentSortMode = useContentSortMode();
  const contentSortDirection = useContentSortDirection();
  const { setContentSortMode, setContentSortDirection } = useUIActions();

  const {
    aiEngineConfig,
    isAiEngineConfigLoaded,
    aiConfigPersistence,
    handleAiEngineConfigChange,
    handleValidateAiProvider,
  } = useAiEngineConfig();

  const {
    availableSearchTags,
    handleClearSearchTags,
    handleToggleSearchTag,
    isSearchActive,
    searchContentTypes,
    searchMatchRapidId,
    searchMatchRapidAlias,
    searchMatchNote,
    searchQuery,
    searchResults,
    searchResultsSortMode,
    searchScope,
    selectedSearchTags,
    setSearchContentTypes,
    setSearchMatchRapidId,
    setSearchMatchRapidAlias,
    setSearchMatchNote,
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
      const message = errorMessage(error);
      useNotificationStore.getState().enqueue({ message: message || "Failed to insert content.", type: "error" });
    },
  });

  const { hideUserGuideOnStartup, handleUserGuideModalClose, handleOpenUserGuide, isUserGuideModalOpen } =
    useUserGuidePreference();

  return {
    aiEngineConfig,
    aiConfigPersistence,
    availableSearchTags,
    contentItemTooltipEnabled,
    contentListAreaRef,
    contentListHeight,
    contentSortDirection,
    contentSortMode,
    currentContents,
    currentLibraryContentIds,
    handleAiEngineConfigChange,
    handleClearSearchTags,
    handleOpenUserGuide,
    handleToggleSearchTag,
    handleValidateAiProvider,
    handleUserGuideModalClose,
    hideUserGuideOnStartup,
    isSearchActive,
    isAiEngineConfigLoaded,
    isUserGuideModalOpen,
    libraries,
    libraryById,
    libraryManagementBarData,
    transferState,
    quickInsert,
    searchContentTypes,
    searchMatchRapidAlias,
    searchMatchRapidId,
    searchMatchNote,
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
    setSearchMatchRapidAlias,
    setSearchMatchRapidId,
    setSearchMatchNote,
    setSearchQuery,
    setSearchScope,
    sortedSearchResults,
  };
}
