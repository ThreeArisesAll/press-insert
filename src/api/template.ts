/**
 * Template API
 */

import { invoke } from "@tauri-apps/api/core";
import type { TemplateValues } from "./types";

export async function extractTemplateVariables(text: string): Promise<string[]> {
  return invoke<string[]>("extract_template_variables", { text });
}

export async function renderTemplateText(text: string, values: TemplateValues): Promise<string> {
  return invoke<string>("render_template_text", { input: { text, values } });
}

export async function resolveDirectInsertTemplateValues(
  requestId: string,
  values: TemplateValues | null,
  error?: string,
): Promise<void> {
  return invoke<void>("resolve_pi_direct_insert_template_values", { input: { requestId, values, error } });
}
