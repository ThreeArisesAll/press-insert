export {
  useQuickInsert,
  type LocateState,
  type LocateResult,
  type QuickInsertCallbacks,
  isValidContentId,
  getContentByIndex,
  formatInputBuffer,
} from "./useQuickInsert";

export { useComboInsert, type ComboInsertCallbacks } from "./useComboInsert";

export { useQuickInsertWindow } from "./useQuickInsertWindow";
export type { QuickInsertState, UseQuickInsertWindowOptions, UseQuickInsertWindowReturn } from "./useQuickInsertWindow";
// ForegroundWindowInfo, registerGlobalShortcut, unregisterGlobalShortcut
// are re-exported from api/tauri.ts (canonical source)
export type { ForegroundWindowInfo } from "../api/tauri";
export { registerGlobalShortcut, unregisterGlobalShortcut } from "../api/tauri";
// CopyPasteResult is defined in api/tauri, not re-exported by useQuickInsertWindow
export type { CopyPasteResult } from "../api/tauri";

export { useLicenseLifecycle } from "./useLicenseLifecycle";
export type { UseLicenseLifecycleReturn } from "./useLicenseLifecycle";
export { useLicenseCheck } from "./useLicenseCheck";
export type { UseLicenseCheckReturn } from "./useLicenseCheck";

export { useEscKeyInterceptor } from "./useEscKeyInterceptor";
export type { UseEscKeyInterceptorOptions } from "./useEscKeyInterceptor";
