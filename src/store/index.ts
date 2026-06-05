export { useContentStore } from "./useContentStore";
export { useLibraryStore } from "./useContentStore";
export { moveContentBetweenLibraries } from "./useContentStore";
export { moveContentsBetweenLibraries } from "./useContentStore";
export type { MoveState } from "./useContentStore";
export { useContentUiStore, useHoveredContentId, useMoveState, useLastAddedContentId } from "./useContentStore";
export { useModalStore } from "./useModalStore";
export type { LongTextEditSource } from "./useModalStore";
export { useAppStore } from "./useAppStore";
export { useNotificationStore } from "./useNotificationStore";
export { useTemplateVariablesStore } from "./useTemplateVariablesStore";
export { useSelectionStore } from "./useSelectionStore";
export type { SelectionScope } from "./useSelectionStore";

// Domain-specific stores (split out of the legacy useAppStore). New code
// should import these directly instead of going through the facade.
//
// NOTE: `useLibraryStore` is intentionally NOT re-exported from `./useLibraryStore`
// here because `useContentStore` already exports a compatibility wrapper with
// the same name. Import the new store via the deep path
// (`../store/useLibraryStore`) until the compat layer is removed in task 3.
export { useLibraries, useLibraryActions } from "./useLibraryStore";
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
  useContentSortMode,
  useContentSortDirection,
  useUIActions,
  resolveEffectiveTheme,
  applyThemeToDocument,
  getPersistedTheme,
  initializeThemeFromStore,
} from "./useUiPreferencesStore";
export type { UiPreferencesStoreState } from "./useUiPreferencesStore";
export { useInputModeStore, useInputMode, useInputBuffer, useIsLocateMode, useInputActions } from "./useInputModeStore";
export type { InputModeStoreState } from "./useInputModeStore";
export { useLicenseStore, useLicense, useIsPro, useLicenseActions } from "./useLicenseStore";
export type { LicenseStoreState } from "./useLicenseStore";

// App store selectors and actions (legacy compatibility surface)
export { buildAppLibraryViewData, getContentsByLibraryId, useAppLibraryViewData } from "./useAppStore";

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
