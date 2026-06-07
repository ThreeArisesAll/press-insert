/**
 * Shortcut and Insert API
 */

import { invoke } from "@tauri-apps/api/core";
import type {
  ForegroundWindowInfo,
  FocusAnchorRect,
  FocusAnchorContext,
  CopyPasteResult,
  ComboInsertPart,
  TemplateValues,
} from "./types";

export async function registerGlobalShortcut(): Promise<boolean> {
  return invoke<boolean>("register_insert_shortcut");
}

export async function unregisterGlobalShortcut(): Promise<boolean> {
  return invoke<boolean>("unregister_insert_shortcut");
}

export async function showInsertWindow(): Promise<ForegroundWindowInfo> {
  return invoke<ForegroundWindowInfo>("show_insert_window");
}

export async function hideInsertWindow(): Promise<boolean> {
  return invoke<boolean>("hide_insert_window");
}

export async function getForegroundWindowInfo(): Promise<ForegroundWindowInfo> {
  return invoke<ForegroundWindowInfo>("get_foreground_window_info_cmd");
}

export async function getPreviousFocusAnchorRect(): Promise<FocusAnchorRect | null> {
  return invoke<FocusAnchorRect | null>("get_previous_focus_anchor_rect");
}

export async function getPreviousFocusAnchorContext(): Promise<FocusAnchorContext | null> {
  return invoke<FocusAnchorContext | null>("get_previous_focus_anchor_context");
}

export async function copyAndPasteContent(
  contentId: number,
  templateValues?: TemplateValues,
): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("copy_and_paste_content", { contentId, templateValues });
  }
  return invoke<CopyPasteResult>("copy_and_paste_content", { contentId });
}

// ============================================================================
// Combo Insert API
// ============================================================================

export async function comboWriteClipboard(text: string): Promise<void> {
  return invoke<void>("combo_write_clipboard", { text });
}

export async function comboSimulatePaste(): Promise<void> {
  return invoke<void>("combo_simulate_paste");
}

export async function comboReturnToPreviousWindow(): Promise<ForegroundWindowInfo | null> {
  try {
    return invoke<ForegroundWindowInfo>("combo_return_to_previous_window");
  } catch {
    return null;
  }
}

export async function comboPerformInsert(text: string, templateValues?: TemplateValues): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("combo_perform_insert", { text, templateValues });
  }
  return invoke<CopyPasteResult>("combo_perform_insert", { text });
}

export async function comboPerformInsertSequence(
  parts: ComboInsertPart[],
  templateValues?: TemplateValues,
): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("combo_perform_insert", { parts, templateValues });
  }
  return invoke<CopyPasteResult>("combo_perform_insert", { parts });
}
