import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getHotkeyCapability, getSettings, isTauri, updateSettings } from "../api";
import type { HotkeyCapability, PreferencesPatch, PreferencesSnapshot, UserPreferences } from "../lib/types";
import { EVENT_PREFS_CHANGED } from "../constants/tauriEvents";
import { errorMessage } from "../utils/errors";
import { applyPreferencesPatch } from "../utils/preferencesPatch";

interface HotkeySettingsContextValue {
  prefs: UserPreferences | null;
  acceptedPrefs: UserPreferences | null;
  capability: HotkeyCapability | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  updatePrefs: (changes: PreferencesPatch | ((current: UserPreferences) => PreferencesPatch)) => Promise<boolean>;
}
const HotkeySettingsContext = createContext<HotkeySettingsContextValue | null>(null);

export function HotkeySettingsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [capability, setCapability] = useState<HotkeyCapability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const acceptedPrefsRef = useRef<UserPreferences | null>(null);
  const acceptedRevisionRef = useRef(-1);
  const latestPrefsRef = useRef<UserPreferences | null>(null);
  const pendingEditsRef = useRef<PreferencesPatch[]>([]);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const readQueueRef = useRef<Promise<void>>(Promise.resolve());

  const publishDraft = useCallback(() => {
    const accepted = acceptedPrefsRef.current;
    if (!accepted) return;
    const draft = pendingEditsRef.current.reduce<UserPreferences>(applyPreferencesPatch, accepted);
    latestPrefsRef.current = draft;
    setPrefs(draft);
  }, []);

  const acceptSnapshot = useCallback(
    (snapshot: PreferencesSnapshot) => {
      // Command acknowledgements and event-triggered reads can arrive out of
      // order. Only the native commit determines which snapshot is newer.
      if (snapshot.revision < acceptedRevisionRef.current) return;
      acceptedRevisionRef.current = snapshot.revision;
      acceptedPrefsRef.current = snapshot.prefs;
      publishDraft();
    },
    [publishDraft],
  );

  // Events invalidate rather than supplying authoritative snapshots.
  const readPreferences = useCallback(() => {
    const task = readQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        acceptSnapshot(await getSettings());
      });
    readQueueRef.current = task;
    return task;
  }, [acceptSnapshot]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [prefsResult, capabilityResult] = await Promise.allSettled([readPreferences(), getHotkeyCapability()]);
    if (capabilityResult.status === "fulfilled") setCapability(capabilityResult.value);
    if (prefsResult.status === "rejected") setError(errorMessage(prefsResult.reason));
    else if (capabilityResult.status === "rejected") setError(errorMessage(capabilityResult.reason));
    setLoading(false);
  }, [readPreferences]);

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
        const handle = await listen(EVENT_PREFS_CHANGED, () => {
          void readPreferences().catch((error) => setError(errorMessage(error)));
        });
        if (cancelled) handle();
        else {
          unlisten = handle;
          await readPreferences();
        }
      } catch (error) {
        setError(errorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [readPreferences]);

  const updatePrefs = useCallback(
    (next: PreferencesPatch | ((current: UserPreferences) => PreferencesPatch)) => {
      const current = latestPrefsRef.current;
      if (!current) return Promise.resolve(false);
      const changes = typeof next === "function" ? next(current) : next;
      pendingEditsRef.current.push(changes);
      publishDraft();
      const task = persistQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          let saved = true;
          try {
            acceptSnapshot(await updateSettings(changes));
            setError(null);
          } catch (error) {
            saved = false;
            setError(errorMessage(error));
          }
          try {
            // Reconcile other writers committing while the command response
            // was travelling back to this WebView.
            await readPreferences();
          } catch (error) {
            setError(errorMessage(error));
          } finally {
            const index = pendingEditsRef.current.indexOf(changes);
            if (index >= 0) pendingEditsRef.current.splice(index, 1);
            publishDraft();
          }
          return saved;
        });
      persistQueueRef.current = task.then(() => undefined);
      return task;
    },
    [acceptSnapshot, publishDraft, readPreferences],
  );

  const acceptedPrefs = acceptedPrefsRef.current;
  const value = useMemo<HotkeySettingsContextValue>(
    () => ({ prefs, acceptedPrefs, capability, loading, error, refresh, updatePrefs }),
    [acceptedPrefs, capability, error, loading, prefs, refresh, updatePrefs],
  );
  return <HotkeySettingsContext.Provider value={value}>{children}</HotkeySettingsContext.Provider>;
}
export function useHotkeySettings() {
  const value = useContext(HotkeySettingsContext);
  if (!value) throw new Error("useHotkeySettings must be used within HotkeySettingsProvider");
  return value;
}
