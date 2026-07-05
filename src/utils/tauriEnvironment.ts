/**
 * Tauri environment detection — single source of truth.
 *
 * Tauri 2 sets `window.__TAURI_INTERNALS__`; the legacy `__TAURI__` check
 * from Tauri 1 is intentionally not performed.
 */

export function checkTauriInternals(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isTauriEnvironment(): boolean {
  return checkTauriInternals();
}

export function hasTauriEventBridge(): boolean {
  return checkTauriInternals();
}
