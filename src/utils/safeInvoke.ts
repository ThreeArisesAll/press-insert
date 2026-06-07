/**
 * Safe wrapper around Tauri's `invoke` with standardized error handling.
 *
 * Wraps every Tauri IPC call in try/catch and returns a discriminated union
 * result so callers can handle errors with type-narrowing instead of
 * try/catch at every call site.
 *
 * @module safeInvoke
 */

import { invoke } from "@tauri-apps/api/core";

export type SafeInvokeSuccess<T> = { ok: true; data: T };
export type SafeInvokeError = { ok: false; error: string };
export type SafeInvokeResult<T> = SafeInvokeSuccess<T> | SafeInvokeError;

/**
 * Safely invoke a Tauri command with standardized error handling.
 *
 * Normalizes caught errors into string messages using the pattern:
 * `error instanceof Error ? error.message : String(error)`
 *
 * @typeParam T - The return type of the Tauri command
 * @param command - The Tauri command name
 * @param args - Arguments to pass to the command
 * @returns A Result object: `{ ok: true, data: T }` on success, `{ ok: false, error: string }` on failure
 */
export async function safeInvoke<T>(command: string, args?: Record<string, unknown>): Promise<SafeInvokeResult<T>> {
  try {
    const data = await invoke<T>(command, args);
    return { ok: true, data };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { ok: false, error: errorMessage };
  }
}
