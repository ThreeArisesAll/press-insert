import { useHotkeySettings } from "../state/HotkeySettingsContext";
import type { UserPreferences } from "../lib/types";

/**
 * Shared persistence helper that wraps save + refresh-on-error.
 * Used by settings pages to persist user preferences with consistent error handling.
 */
export function usePersistPrefs(namespace: string) {
  const { refresh, updatePrefs: savePrefs } = useHotkeySettings();

  return async (resolveNext: (current: UserPreferences) => UserPreferences, failureMessage: string) => {
    try {
      await savePrefs(resolveNext);
    } catch (error) {
      console.error(`[${namespace}] failed to save preferences`, error);
      console.error(`[${namespace}]`, failureMessage);
      await refresh().catch((refreshError) => {
        console.warn(`[${namespace}] failed to refresh preferences after save error`, refreshError);
      });
    }
  };
}
