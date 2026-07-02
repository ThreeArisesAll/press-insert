export { moveContentBetweenLibraries, moveContentsBetweenLibraries } from "./useContentDataStore";
export type { MoveResult } from "./useContentDataStore";
export type { MoveState } from "./useContentStore";
export { useContentUiStore, useHoveredContentId, useMoveState, useLastAddedContentId } from "./useContentStore";
export { useModalStore } from "./useModalStore";
export type { ModalState } from "./useModalStore";
export { useNotificationStore } from "./useNotificationStore";
export { useTemplateVariablesStore } from "./useTemplateVariablesStore";
export { useSelectionStore } from "./useSelectionStore";
export type { SelectionScope } from "./useSelectionStore";

// Unified state actions — coordinated multi-store mutations
export {
  coordinatedUpdate,
  isInsideCoordinatedUpdate,
  getSelectedContentId,
  setSelectedContentId,
  clearContentSelection,
  selectSingleContent,
  toggleSingleContent,
  toggleCtrlSelectedContent,
  pruneSelectedContentIds,
  toggleSelectedContentId,
  selectRangeContent,
  extendRangeContent,
  selectAllContent,
  setContentFocusId,
  getSelectionSnapshot,
} from "./stateActions";

// Domain-specific stores (split out of the legacy useAppStore).
export { useLibraryStore, useLibraries, useLibraryActions } from "./useLibraryStore";
export type { LibraryStoreState } from "./useLibraryStore";
export { useContentDataStore, useContents, useContentActions } from "./useContentDataStore";
export type { ContentDataStoreState } from "./useContentDataStore";
export {
  useUiPreferencesStore,
  useTheme,
  useWindowBehavior,
  useAutoAppendComboSpace,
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
export { useInputModeStore, useInputMode, useInputBuffer, useIsLocateMode, useInputActions } from "./useInputModeStore";
export type { InputModeStoreState } from "./useInputModeStore";
export { useLicenseStore, useLicense, useIsPro, useLicenseActions } from "./useLicenseStore";
export type { LicenseStoreState } from "./useLicenseStore";

export { buildAppLibraryViewData, getContentsByLibraryId, useAppLibraryViewData } from "./libraryViewData";
export type { AppLibraryViewData, LibraryListDataItem } from "./libraryViewData";

// Combo insert state management
export {
  useComboStore,
  useComboState,
  useComboSelectedIds,
  useComboItems,
  useComboResult,
  useComboError,
  useIsInserting,
  useIsComboInputMode,
  useIsAssembleState,
  useIsInsertState,
  useComboActions,
  useComboStats,
} from "./useComboStore";
export type { ComboState, ComboItem, ComboResult } from "./useComboStore";

export {
  useQuickInsertStore,
  useQuickInsertFlowState,
  useQuickInsertError,
  useIsQuickInserting,
} from "./useQuickInsertStore";
export type { QuickInsertFlowState, QuickInsertError } from "./useQuickInsertStore";
