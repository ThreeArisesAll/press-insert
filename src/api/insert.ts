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

export async function getInsertTargetFocusAnchorRect(): Promise<FocusAnchorRect | null> {
  return invoke<FocusAnchorRect | null>("get_insert_target_focus_anchor_rect");
}

export async function getInsertTargetFocusAnchorContext(): Promise<FocusAnchorContext | null> {
  return invoke<FocusAnchorContext | null>("get_insert_target_focus_anchor_context");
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

export async function comboPerformInsertSequence(
  parts: ComboInsertPart[],
  templateValues?: TemplateValues,
): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("combo_perform_insert", { parts, templateValues });
  }
  return invoke<CopyPasteResult>("combo_perform_insert", { parts });
}
