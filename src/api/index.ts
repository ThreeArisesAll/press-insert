/**
 * Unified IPC contract layer — the single entry point for all Tauri calls.
 *
 * Import from "../api" (or a deeper relative path to this file). Do NOT import
 * `invoke` from `@tauri-apps/api/core` directly in components/hooks; that is
 * enforced by `scripts/check-api-layer.mjs`.
 */

// ── Primitives ──
export { invokeOrMock, isTauri } from "./_invoke";

// ── Error handling ──
export { normalizeError, errorMessage } from "../utils/errors";
export type { PressInsertErrorKind, StructuredError } from "../utils/errors";

// ── Types (insert/content shapes) ──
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

// ── Libraries ──
export { getLibraries, createLibrary, updateLibrary, deleteLibrary, reorderLibraries } from "./libraries";

// ── Contents ──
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
  updateContent,
  updateContentRapidId,
  saveContentFilePath,
  checkFileExists,
  getFileInfo,
  readContentFileDataUrl,
  captureAndSaveUrlThumbnail,
} from "./contents";
export type { FindLostFilesResult, UpdateContentInput, FileInfo } from "./contents";

// ── Clipboard ──
export {
  getClipboardText,
  setClipboardText,
  getClipboardImage,
  startClipboardMonitoring,
  stopClipboardMonitoring,
  isClipboardMonitoringEnabled,
  getClipboardMaxItems,
} from "./clipboard";

// ── Insert ──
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

// ── Template ──
export {
  extractTemplateVariables,
  renderTemplateText,
  resolveDirectInsertTemplateValues,
  checkPendingTemplateRequests,
} from "./template";

// ── License ──
export {
  activateLicense,
  validateLicense,
  getLicenseInfo,
  purchasePro,
  restorePurchases,
  devTogglePremium,
} from "./license";

// ── Settings (key/value store) ──
export { getSetting, setSetting } from "./settings";

// ── AI ──
export {
  getAiEngineConfig,
  setAiEngineConfig,
  startAiTask,
  cancelAiTask,
  validateAiProvider,
  toTaskProviderConfig,
} from "./ai";

// ── Window ──
export { setWindowBehavior, getWindowBehavior } from "./window";

// ── Data Exchange ──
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

// ── Preferences (settings object) ──
export { getSettings, getDefaultStyleSystemPrompts, setSettings } from "./preferences";

// ── Dictation ──
export { startDictation, stopDictation, cancelDictation, handleWindowHotkeyEvent, repolish } from "./dictation";

// ── Style packs ──
export {
  setDefaultPolishMode,
  setStyleEnabled,
  listStylePacks,
  saveStylePack,
  createStylePackFromTemplate,
  previewStylePackRuntime,
  setActiveStylePack,
  setStylePackEnabled,
  resetBuiltinStylePack,
  deleteStylePack,
  importStylePackFromZip,
  exportStylePackToZip,
} from "./stylePacks";

// ── Dictionary / hot words / correction rules ──
export {
  listVocab,
  addVocab,
  removeVocab,
  setVocabEnabled,
  listCorrectionRules,
  addCorrectionRule,
  removeCorrectionRule,
  setCorrectionRuleEnabled,
  listVocabPresets,
  saveVocabPresets,
} from "./dictionary";

// ── History ──
export { listHistory, deleteHistoryEntry, clearHistory, readAudioRecording } from "./history";

// ── Hotkeys ──
export {
  validateShortcutBinding,
  setDictationHotkey,
  setTranslationHotkey,
  validateComboHotkey,
  setComboHotkey,
  setShortcutRecordingActive,
} from "./hotkeys";

// ── QA window ──
export { getQaHotkeyLabel, setQaHotkey, qaWindowDismiss, qaWindowPin } from "./qa";

// ── Permissions ──
export {
  checkAccessibilityPermission,
  requestAccessibilityPermission,
  checkMicrophonePermission,
  requestMicrophonePermission,
  openSystemSettings,
} from "./permissions";

// ── Providers ──
export { validateProviderCredentials, listProviderModels } from "./providers";

// ── Credentials ──
export {
  getCredentials,
  setCredential,
  setActiveAsrProvider,
  setActiveLlmProvider,
  readCredential,
} from "./credentials";

// ── Misc (network, hotkey status/IME/microphone/video config) ──
export {
  getHotkeyStatus,
  getHotkeyCapability,
  getWindowsImeStatus,
  checkNetwork,
  listMicrophoneDevices,
  startMicrophoneLevelMonitor,
  stopMicrophoneLevelMonitor,
  getVideoExtensionConfig,
} from "./misc";
export type { NetworkCheckResult, VideoExtensionConfig } from "./misc";

// ── Languages ──
export { getSupportedLanguageVariants } from "./languages";

// ── System (shell open, file open, video probe/thumb, autostart, storekit) ──
export {
  openExternal,
  openInSystem,
  probeVideoCodec,
  generateVideoThumbnail,
  isAutostartEnabled,
  setAutostartEnabled,
  checkStorekitEntitlement,
} from "./system";
export type { VideoProbeWarning, VideoProbeWarnings } from "./system";
