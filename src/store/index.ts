export { transferContentsToLibrary } from "./useContentDataStore";
export type { TransferResult } from "./useContentDataStore";
export type { TransferState } from "./useContentStore";
export { useContentUiStore, useHoveredContentId, useTransferState, useLastAddedContentId } from "./useContentStore";
export { useModalStore } from "./useModalStore";
export { useNotificationStore } from "./useNotificationStore";
export { useTemplateVariablesStore } from "./useTemplateVariablesStore";
export { useSelectionStore } from "./useSelectionStore";
export type { SelectionScope } from "./useSelectionStore";

// Unified state actions — multi-store selection mutations
export {
  getSelectedContentId,
  clearContentSelection,
  selectSingleContent,
  toggleSingleContent,
  toggleCtrlSelectedContent,
  pruneSelectedContentIds,
  selectRangeContent,
  extendRangeContent,
  selectAllContent,
  setContentFocusId,
  getSelectionSnapshot,
} from "./stateActions";

// Domain-specific stores (split out of the legacy useAppStore).
export { useLibraryStore, useLibraries, useLibraryActions } from "./useLibraryStore";
export type { LibraryStoreState } from "./useLibraryStore";
export { useContentDataStore, useContents } from "./useContentDataStore";
export type { ContentDataStoreState } from "./useContentDataStore";
export {
  useUiPreferencesStore,
  useTheme,
  useLayoutMode,
  useWindowBehavior,
  useAutoAppendMultiTokenSpace,
  useMultiTokenSeparator,
  useMultiTokenSentenceEnd,
  getEffectiveMultiTokenSeparator,
  getEffectiveMultiTokenSentenceEnd,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useQuickSettingsBarVisible,
  useContentSortMode,
  useContentSortDirection,
  useUIActions,
  resolveEffectiveTheme,
  applyThemeToDocument,
  getPersistedTheme,
  initializeThemeFromStore,
  useThemeSync,
} from "./useUiPreferencesStore";
export type { UiPreferencesStoreState } from "./useUiPreferencesStore";
export { useInputModeStore } from "./useInputModeStore";
export type { InputModeStoreState } from "./useInputModeStore";
export { useLicenseStore, useIsPro } from "./useLicenseStore";
export type { LicenseStoreState } from "./useLicenseStore";

export { buildAppLibraryViewData, useAppLibraryViewData } from "./libraryViewData";
export type { AppLibraryViewData, LibraryManagementBarDataItem } from "./libraryViewData";

export { useQuickInsertStore } from "./useQuickInsertStore";
export type { QuickInsertFlowState, QuickInsertError } from "./useQuickInsertStore";
