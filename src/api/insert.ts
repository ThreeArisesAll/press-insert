/**
 * Shortcut and Insert API
 */

import { invoke } from "@tauri-apps/api/core";
import type { InsertPlanPart } from "../utils/insertPlan";
import type { FocusAnchorContext, CopyPasteResult, TemplateValues } from "./types";

export async function registerGlobalShortcut(): Promise<boolean> {
  return invoke<boolean>("register_insert_shortcut");
}

export async function unregisterGlobalShortcut(): Promise<boolean> {
  return invoke<boolean>("unregister_insert_shortcut");
}

export async function showInsertWindow(): Promise<void> {
  return invoke<void>("show_insert_window");
}

export async function hideInsertWindow(): Promise<boolean> {
  return invoke<boolean>("hide_insert_window");
}

export async function getInsertTargetFocusAnchorContext(): Promise<FocusAnchorContext | null> {
  return invoke<FocusAnchorContext | null>("get_insert_target_focus_anchor_context");
}

export async function multiTokenPerformInsertSequence(
  parts: InsertPlanPart[],
  separator: string,
  sentenceEnd: string,
  templateValues?: TemplateValues,
): Promise<CopyPasteResult> {
  return invoke<CopyPasteResult>("multi_token_perform_insert", {
    parts,
    separator,
    sentenceEnd,
    ...(templateValues === undefined ? {} : { templateValues }),
  });
}
