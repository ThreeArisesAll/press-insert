/**
 * Tauri environment detection utility
 */

/**
 * Check if in Tauri environment
 *
 * In Tauri 2, the __TAURI__ object structure is different from Tauri 1
 * Check for the existence of window.__TAURI__ or window.__TAURI_INTERNALS__
 */
export function isTauriEnvironment(): boolean {
  if (typeof window === 'undefined') return false;

  const hasTauri = '__TAURI__' in window;
  const hasTauriInternals = '__TAURI_INTERNALS__' in window;

  return hasTauri || hasTauriInternals;
}

/**
 * Check whether the Tauri event bridge is available.
 */
export function hasTauriEventBridge(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}
