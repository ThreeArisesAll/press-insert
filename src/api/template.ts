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

/**
 * Check for pending direct-insert template requests that were emitted before
 * the frontend event listener was registered (P1-5 race-condition fix).
 *
 * Called on mount to recover any template-value requests whose events were
 * lost because the backend emitted them before React's `useEffect` registered
 * the `pi://template_values_requested` listener.
 *
 * @returns Array of pending template requests (may be empty).
 */
export async function checkPendingTemplateRequests(): Promise<DirectInsertTemplateValuesRequest[]> {
  return invoke<DirectInsertTemplateValuesRequest[]>("check_pending_template_requests");
}
