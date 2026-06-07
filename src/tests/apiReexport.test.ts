/**
 * Structural test: verifies that api/index.ts re-exports every symbol
 * that was previously available from the monolithic api/tauri.ts.
 * This guards against accidental omission during the domain split.
 */
import { describe, expect, it } from "vitest";

import * as api from "../api";

// Type-only imports to verify re-exports compile correctly
import type {
  ContentPositionUpdateItem,
  ForegroundWindowInfo,
  FocusAnchorRect,
  FocusAnchorContext,
  CopyPasteResult,
  ComboInsertPart,
  TemplateValues,
  DirectInsertTemplateValuesRequest,
  TauriEvent,
  EventListener,
  ImportMode,
  ExportMissingImagePolicy,
  ImportFilePayload,
  ExportCustomLibrariesToFileResult,
  DetectImportJsonFormatResult,
  ImportCustomLibrariesJsonResult,
  DataTransferProgressEvent,
  DataTransferCompletedEvent,
  DataTransferFailedEvent,
} from "../api";

describe("api/index.ts re-export completeness", () => {
  it("exports all library API functions", () => {
    expect(typeof api.getLibraries).toBe("function");
    expect(typeof api.getLibrary).toBe("function");
    expect(typeof api.createLibrary).toBe("function");
    expect(typeof api.updateLibrary).toBe("function");
    expect(typeof api.deleteLibrary).toBe("function");
    expect(typeof api.reorderLibraries).toBe("function");
  });

  it("exports all content API functions", () => {
    expect(typeof api.getContents).toBe("function");
    expect(typeof api.getContentsBulk).toBe("function");
    expect(typeof api.getContent).toBe("function");
    expect(typeof api.createContent).toBe("function");
    expect(typeof api.updateContent).toBe("function");
    expect(typeof api.updateContentRapidId).toBe("function");
    expect(typeof api.setContentTags).toBe("function");
    expect(typeof api.deleteContent).toBe("function");
    expect(typeof api.clearLibraryContents).toBe("function");
    expect(typeof api.moveContentToLibrary).toBe("function");
    expect(typeof api.reorderContents).toBe("function");
    expect(typeof api.updateContentsPositions).toBe("function");
    expect(typeof api.toggleContentStar).toBe("function");
    expect(typeof api.savePageThumbnail).toBe("function");
    expect(typeof api.updateContentThumbnail).toBe("function");
    expect(typeof api.searchContents).toBe("function");
  });

  it("exports all clipboard API functions", () => {
    expect(typeof api.getClipboardText).toBe("function");
    expect(typeof api.setClipboardText).toBe("function");
    expect(typeof api.getClipboardImage).toBe("function");
    expect(typeof api.startClipboardMonitoring).toBe("function");
    expect(typeof api.stopClipboardMonitoring).toBe("function");
    expect(typeof api.isClipboardMonitoringEnabled).toBe("function");
    expect(typeof api.getClipboardMaxItems).toBe("function");
  });

  it("exports all insert API functions", () => {
    expect(typeof api.registerGlobalShortcut).toBe("function");
    expect(typeof api.unregisterGlobalShortcut).toBe("function");
    expect(typeof api.showInsertWindow).toBe("function");
    expect(typeof api.hideInsertWindow).toBe("function");
    expect(typeof api.getForegroundWindowInfo).toBe("function");
    expect(typeof api.getPreviousFocusAnchorRect).toBe("function");
    expect(typeof api.getPreviousFocusAnchorContext).toBe("function");
    expect(typeof api.copyAndPasteContent).toBe("function");
    expect(typeof api.comboWriteClipboard).toBe("function");
    expect(typeof api.comboSimulatePaste).toBe("function");
    expect(typeof api.comboReturnToPreviousWindow).toBe("function");
    expect(typeof api.comboPerformInsert).toBe("function");
    expect(typeof api.comboPerformInsertSequence).toBe("function");
  });

  it("exports all template API functions", () => {
    expect(typeof api.extractTemplateVariables).toBe("function");
    expect(typeof api.renderTemplateText).toBe("function");
    expect(typeof api.resolveDirectInsertTemplateValues).toBe("function");
  });

  it("exports all license API functions", () => {
    expect(typeof api.activateLicense).toBe("function");
    expect(typeof api.validateLicense).toBe("function");
    expect(typeof api.getMachineCode).toBe("function");
    expect(typeof api.checkIsPro).toBe("function");
    expect(typeof api.getLicenseInfo).toBe("function");
  });

  it("exports all settings API functions", () => {
    expect(typeof api.getSetting).toBe("function");
    expect(typeof api.setSetting).toBe("function");
    expect(typeof api.getAutostartEnabled).toBe("function");
    expect(typeof api.setAutostartEnabled).toBe("function");
  });

  it("exports all AI API functions", () => {
    expect(typeof api.getAiEngineConfig).toBe("function");
    expect(typeof api.setAiEngineConfig).toBe("function");
    expect(typeof api.startAiTask).toBe("function");
    expect(typeof api.cancelAiTask).toBe("function");
    expect(typeof api.validateAiProvider).toBe("function");
  });

  it("exports all window API functions", () => {
    expect(typeof api.showMainWindow).toBe("function");
    expect(typeof api.hideMainWindow).toBe("function");
    expect(typeof api.toggleAlwaysOnTop).toBe("function");
    expect(typeof api.setWindowBehavior).toBe("function");
  });

  it("exports all data exchange API functions", () => {
    expect(typeof api.exportCustomLibrariesToFile).toBe("function");
    expect(typeof api.detectImportJsonFormat).toBe("function");
    expect(typeof api.importCustomLibrariesJson).toBe("function");
  });
});
