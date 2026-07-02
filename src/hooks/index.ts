export {
  useQuickInsert,
  type QuickInsertFlowState,
  type QuickInsertError,
  type QuickInsertCallbacks,
  isValidContentId,
  getContentByIndex,
  formatInputBuffer,
} from "./useQuickInsert";

export { useComboInsert, type ComboInsertCallbacks } from "./useComboInsert";

export { useQuickInsertWindow } from "./useQuickInsertWindow";
export type { QuickInsertState, UseQuickInsertWindowOptions, UseQuickInsertWindowReturn } from "./useQuickInsertWindow";
// ForegroundWindowInfo, registerGlobalShortcut, unregisterGlobalShortcut
// are re-exported from api/index.ts (canonical source)
export type { ForegroundWindowInfo } from "../api";
export { registerGlobalShortcut, unregisterGlobalShortcut } from "../api";
// CopyPasteResult is defined in api, not re-exported by useQuickInsertWindow
export type { CopyPasteResult } from "../api";

export { useEscKeyInterceptor } from "./useEscKeyInterceptor";
export type { UseEscKeyInterceptorOptions } from "./useEscKeyInterceptor";
