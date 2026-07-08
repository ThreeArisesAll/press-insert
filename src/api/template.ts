/**
 * Template API
 */

import { invoke } from "@tauri-apps/api/core";
import type { DirectInsertTemplateValuesRequest, TemplateValues } from "./types";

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

// ponytail: recovers template-value requests whose events fired before the FE listener registered (P1-5 race); empty = none pending.
export async function checkPendingTemplateRequests(): Promise<DirectInsertTemplateValuesRequest[]> {
  return invoke<DirectInsertTemplateValuesRequest[]>("check_pending_template_requests");
}
