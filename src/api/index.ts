/** Unified API re-exports — import from "../api", not individual domain files. */

// Error handling
export { normalizeError, errorMessage } from "../utils/errors";
export type { PressInsertErrorKind, StructuredError } from "../utils/errors";

// Types
export type {
  ContentPositionUpdateItem,
  ForegroundWindowInfo,
  FocusAnchorRect,
  FocusAnchorContext,
  CopyPasteResult,
  MultiTokenInsertPart,
  TemplateValues,
  DirectInsertTemplateValuesRequest,
} from "./types";

// Libraries
export { getLibraries, createLibrary, updateLibrary, deleteLibrary, reorderLibraries } from "./libraries";

// Contents
export {
  getContents,
  getContentsBulk,
  createContent,
  updateContentRapidAlias,
  setContentTags,
  deleteContent,
  clearLibraryContents,
  transferContentToLibrary,
  updateContentsPositions,
  setContentStarred,
  savePageThumbnailFromPath,
  updateContentThumbnail,
  findLostFiles,
} from "./contents";
export type { FindLostFilesResult } from "./contents";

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
  getInsertTargetFocusAnchorContext,
  copyAndPasteContent,
  multiTokenPerformInsertSequence,
} from "./insert";

// Template
export {
  extractTemplateVariables,
  renderTemplateText,
  resolveDirectInsertTemplateValues,
  checkPendingTemplateRequests,
} from "./template";

// License
export {
  activateLicense,
  validateLicense,
  getLicenseInfo,
  purchasePro,
  restorePurchases,
  devTogglePremium,
} from "./license";

// Settings
export { getSetting, setSetting } from "./settings";

// AI
export {
  getAiEngineConfig,
  setAiEngineConfig,
  startAiTask,
  cancelAiTask,
  validateAiProvider,
  toTaskProviderConfig,
} from "./ai";

// Window
export { setWindowBehavior } from "./window";

// Data Exchange
export type {
  ImportMode,
  ExportMissingMediaPolicy,
  ImportFilePayload,
  ExportCustomLibrariesToFileResult,
  DetectImportJsonFormatResult,
  ImportCustomLibrariesJsonResult,
  DataTransferProgressEvent,
  DataTransferCompletedEvent,
  DataTransferFailedEvent,
} from "./dataExchange";

export { exportCustomLibrariesToFile, detectImportJsonFormat, importCustomLibrariesJson } from "./dataExchange";
