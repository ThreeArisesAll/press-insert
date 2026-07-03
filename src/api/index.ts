/**
 * Unified API re-exports.
 * All consumers should import from "@/api" or "../api" instead of individual domain files.
 */

// Types
export type {
  ContentPositionUpdateItem,
  ForegroundWindowInfo,
  FocusAnchorRect,
  FocusAnchorContext,
  CopyPasteResult,
  ComboInsertPart,
  TemplateValues,
  DirectInsertTemplateValuesRequest,
} from "./types";

// Libraries
export { getLibraries, getLibrary, createLibrary, updateLibrary, deleteLibrary, reorderLibraries } from "./libraries";

// Contents
export {
  getContents,
  getContentsBulk,
  getContent,
  createContent,
  updateContent,
  updateContentRapidId,
  setContentTags,
  deleteContent,
  clearLibraryContents,
  moveContentToLibrary,
  reorderContents,
  updateContentsPositions,
  toggleContentStar,
  savePageThumbnailFromPath,
  updateContentThumbnail,
  searchContents,
} from "./contents";

// Clipboard
export {
  getClipboardText,
  setClipboardText,
  getClipboardImage,
  startClipboardMonitoring,
  stopClipboardMonitoring,
  isClipboardMonitoringEnabled,
  getClipboardMaxItems,
} from "./clipboard";

// Insert
export {
  registerGlobalShortcut,
  unregisterGlobalShortcut,
  showInsertWindow,
  hideInsertWindow,
  getForegroundWindowInfo,
  getPreviousFocusAnchorRect,
  getPreviousFocusAnchorContext,
  copyAndPasteContent,
  comboWriteClipboard,
  comboSimulatePaste,
  comboReturnToPreviousWindow,
  comboPerformInsert,
  comboPerformInsertSequence,
} from "./insert";

// Template
export {
  extractTemplateVariables,
  renderTemplateText,
  resolveDirectInsertTemplateValues,
  checkPendingTemplateRequests,
} from "./template";

// License
export { activateLicense, validateLicense, getMachineCode, checkIsPro, getLicenseInfo } from "./license";

// Settings
export { getSetting, setSetting } from "./settings";

// AI
export { getAiEngineConfig, setAiEngineConfig, startAiTask, cancelAiTask, validateAiProvider } from "./ai";

// Window
export { showMainWindow, hideMainWindow, toggleAlwaysOnTop, setWindowBehavior } from "./window";

// Data Exchange
export type {
  ImportMode,
  ExportMissingImagePolicy,
  ImportFilePayload,
  ExportCustomLibrariesToFileResult,
  DetectImportJsonFormatResult,
  ImportCustomLibrariesJsonResult,
  DataTransferProgressEvent,
  DataTransferCompletedEvent,
  DataTransferFailedEvent,
} from "./dataExchange";

export { exportCustomLibrariesToFile, detectImportJsonFormat, importCustomLibrariesJson } from "./dataExchange";
