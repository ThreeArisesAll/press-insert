import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getHotkeyCapability, getSettings, isTauri, setSettings } from "../api";
import type { HotkeyCapability, UserPreferences } from "../lib/types";
import { EVENT_PREFS_CHANGED } from "../constants/tauriEvents";
import { errorMessage } from "../utils/errors";

interface HotkeySettingsContextValue {
  prefs: UserPreferences | null;
  capability: HotkeyCapability | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  updatePrefs: (next: UserPreferences | ((current: UserPreferences) => UserPreferences)) => Promise<boolean>;
}

const HotkeySettingsContext = createContext<HotkeySettingsContextValue | null>(null);

export function HotkeySettingsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [capability, setCapability] = useState<HotkeyCapability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const latestPrefsRef = useRef<UserPreferences | null>(null);
  // Tracks the number of in-flight save operations. While > 0, prefs:changed
  // events are ignored to prevent stale events from previous saves reverting
  // optimistic updates. The optimistic state already has the correct values,
  // and external changes during saves would be overwritten by our saves anyway.
  const pendingSaveCountRef = useRef(0);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prefsResult, capabilityResult] = await Promise.allSettled([getSettings(), getHotkeyCapability()]);
      let nextError: string | null = null;
      if (prefsResult.status === "fulfilled") {
        latestPrefsRef.current = prefsResult.value;
        setPrefs(prefsResult.value);
      } else {
        console.error("[hotkey-settings] failed to load preferences", prefsResult.reason);
        nextError = errorMessage(prefsResult.reason);
      }
      if (capabilityResult.status === "fulfilled") {
        setCapability(capabilityResult.value);
      } else {
        console.error("[hotkey-settings] failed to load hotkey capability", capabilityResult.reason);
        nextError = errorMessage(capabilityResult.reason);
      }
      setError(nextError);
    } catch (error) {
      console.error("[hotkey-settings] failed to refresh hotkey settings", error);
      setError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  const queueSetSettings = useCallback((resolved: UserPreferences) => {
    const task = persistQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        await setSettings(resolved);
      });
    persistQueueRef.current = task;
    return task;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const handle = await listen<UserPreferences>(EVENT_PREFS_CHANGED, (event) => {
          const nextPrefs = event.payload;
          if (!nextPrefs) return;
          // Ignore stale events from previous saves while we have pending
          // optimistic updates in-flight. This prevents a queued save's
          // prefs:changed event from reverting a newer optimistic update.
          if (pendingSaveCountRef.current > 0) return;
          latestPrefsRef.current = nextPrefs;
          setPrefs(nextPrefs);
        });
        if (cancelled) {
          handle();
        } else {
          unlisten = handle;
        }
      } catch (error) {
        console.warn("[settings] prefs:changed listener setup failed", error);
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    latestPrefsRef.current = prefs;
  }, [prefs]);

  const updatePrefs = useCallback(
    async (next: UserPreferences | ((current: UserPreferences) => UserPreferences)) => {
      const current = latestPrefsRef.current;
      if (!current) return false;
      const resolved = typeof next === "function" ? next(current) : next;
      if (resolved === current) return true;
      setPrefs(resolved);
      latestPrefsRef.current = resolved;
      pendingSaveCountRef.current += 1;
      try {
        await queueSetSettings(resolved);
        return true;
      } catch (error) {
        console.error("[hotkey-settings] failed to save preferences", error);
        if (latestPrefsRef.current === resolved) {
          await refresh().catch((refreshError) => {
            console.warn("[hotkey-settings] failed to refresh preferences after save error", refreshError);
          });
        }
        return false;
      } finally {
        pendingSaveCountRef.current -= 1;
      }
    },
    [queueSetSettings, refresh],
  );

  const value = useMemo<HotkeySettingsContextValue>(
    () => ({ prefs, capability, loading, error, refresh, updatePrefs }),
    [capability, error, loading, prefs, refresh, updatePrefs],
  );

  return <HotkeySettingsContext.Provider value={value}>{children}</HotkeySettingsContext.Provider>;
}

export function useHotkeySettings() {
  const value = useContext(HotkeySettingsContext);
  if (!value) {
    throw new Error("useHotkeySettings must be used within HotkeySettingsProvider");
  }
  return value;
}
