/**
 * Shortcut and Insert API
 */

import { invoke } from "@tauri-apps/api/core";
import type {
  ForegroundWindowInfo,
  FocusAnchorContext,
  CopyPasteResult,
  MultiTokenInsertPart,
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

export async function getInsertTargetFocusAnchorContext(): Promise<FocusAnchorContext | null> {
  return invoke<FocusAnchorContext | null>("get_insert_target_focus_anchor_context");
}

// ponytail: Rust does template_values.unwrap_or_default(), so None == Some({});
// undefined is dropped by JSON.stringify → None, no need to branch on emptiness.
export async function copyAndPasteContent(
  contentId: number,
  templateValues?: TemplateValues,
): Promise<CopyPasteResult> {
  return invoke<CopyPasteResult>("copy_and_paste_content", { contentId, templateValues });
}

export async function multiTokenPerformInsertSequence(
  parts: MultiTokenInsertPart[],
  templateValues?: TemplateValues,
): Promise<CopyPasteResult> {
  return invoke<CopyPasteResult>("multi_token_perform_insert", { parts, templateValues });
}
