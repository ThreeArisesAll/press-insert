/**
 * IPC primitive for the unified API layer.
 *
 * Domain wrappers use `invoke` for native commands and `invokeOrMock` for
 * settings screens that support browser development. No code outside
 * `src/api/` should touch `@tauri-apps/api/core`'s `invoke` directly
 * (enforced by `scripts/check-api-layer.mjs`).
 *
 * When the webview is not running under Tauri (e.g. `vite dev` in a plain
 * browser), the `mock` factory supplies a fallback so settings UI screens can
 * be iterated on without the native backend.
 */

import { rejectVoiceInput, VOICE_INPUT_COMMANDS } from "../lib/voiceInputAvailability";
import { checkTauriInternals } from "../utils/tauriEnvironment";

export { invoke } from "@tauri-apps/api/core";

export const isTauri = checkTauriInternals();

/**
 * Invoke a Tauri command, falling back to `mock()` when not running under Tauri.
 *
 * @param cmd     Tauri command name (registered in `main.rs` `invoke_handler!`).
 * @param args    Argument object passed straight through to `invoke`.
 * @param mock    Factory invoked only in the non-Tauri (browser dev) path.
 */
export async function invokeOrMock<T>(
  cmd: string,
  args: Record<string, unknown> | undefined,
  mock: () => T,
): Promise<T> {
  if (VOICE_INPUT_COMMANDS.has(cmd)) {
    return rejectVoiceInput();
  }
  if (!isTauri) {
    return mock();
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}
