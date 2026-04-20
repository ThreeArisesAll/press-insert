import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAutostartEnabled as getAutostartEnabledApi,
  getSetting as getSettingApi,
  setAutostartEnabled as setAutostartEnabledApi,
  setSetting as setSettingApi,
} from "../api/tauri";
import { SETTINGS_SYNC_EVENT } from "../constants/settingsEvents";
import { applyThemeToDocument, useAppStore } from "../store";
import type { PasteHotkeyMode } from "../types";
import { isTauriEnvironment } from "../utils/tauriEnvironment";

const LAUNCH_AT_STARTUP_CACHE_KEY = "press-insert-launch-at-startup";
const DEFAULT_PASTE_HOTKEY_MODE: PasteHotkeyMode = "ctrl-v";
const PASTE_HOTKEY_MODE_SETTING_KEY = "pi_paste_hotkey_mode";
const CONTENT_ITEM_TOOLTIP_SETTING_KEY = "pi_content_item_tooltip_enabled";

interface UseDesktopSettingsOptions {
  showAppNotice: (message: string, type?: "info" | "error") => void;
}

interface UseDesktopSettingsResult {
  handleLaunchAtStartupToggle: () => void;
  handlePasteHotkeyModeChange: (mode: PasteHotkeyMode) => void;
  isLaunchAtStartupAvailable: boolean;
  launchAtStartupEnabled: boolean;
  pasteHotkeyMode: PasteHotkeyMode;
}

function readStoredBoolean(key: string, fallbackValue: boolean): boolean {
  const rawValue = localStorage.getItem(key);
  if (rawValue === null) {
    return fallbackValue;
  }

  return rawValue === "true";
}

function normalizePasteHotkeyMode(value: string | null | undefined): PasteHotkeyMode {
  return value === "ctrl-shift-v" ? "ctrl-shift-v" : DEFAULT_PASTE_HOTKEY_MODE;
}

function normalizeStoredBoolean(value: string | null | undefined, fallbackValue: boolean): boolean {
  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return fallbackValue;
}

export function useDesktopSettings({
  showAppNotice,
}: UseDesktopSettingsOptions): UseDesktopSettingsResult {
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);
  const contentItemTooltipEnabled = useAppStore((state) => state.contentItemTooltipEnabled);
  const setContentItemTooltipEnabled = useAppStore((state) => state.setContentItemTooltipEnabled);
  const [launchAtStartupEnabled, setLaunchAtStartupEnabled] = useState(() =>
    readStoredBoolean(LAUNCH_AT_STARTUP_CACHE_KEY, false)
  );
  const [isLaunchAtStartupAvailable, setIsLaunchAtStartupAvailable] = useState(false);
  const [pasteHotkeyMode, setPasteHotkeyMode] =
    useState<PasteHotkeyMode>(DEFAULT_PASTE_HOTKEY_MODE);
  const contentItemTooltipSyncReadyRef = useRef(false);
  const launchAtStartupToggleRequestSeqRef = useRef(0);

  const syncLaunchAtStartupFromBackend = useCallback(() => {
    if (!isTauriEnvironment()) {
      setIsLaunchAtStartupAvailable(false);
      return;
    }

    let cancelled = false;

    void getAutostartEnabledApi()
      .then((enabled) => {
        if (!cancelled) {
          setLaunchAtStartupEnabled(enabled);
          setIsLaunchAtStartupAvailable(true);
        }
      })
      .catch((error) => {
        console.error("[useDesktopSettings] Failed to load Launch at Startup setting:", error);
        if (!cancelled) {
          setIsLaunchAtStartupAvailable(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const syncPasteHotkeyModeFromBackend = useCallback(() => {
    if (!isTauriEnvironment()) {
      setPasteHotkeyMode(DEFAULT_PASTE_HOTKEY_MODE);
      return;
    }

    let cancelled = false;

    void getSettingApi(PASTE_HOTKEY_MODE_SETTING_KEY)
      .then((value) => {
        if (!cancelled) {
          setPasteHotkeyMode(normalizePasteHotkeyMode(value));
        }
      })
      .catch((error) => {
        console.error("[useDesktopSettings] Failed to load paste hotkey mode:", error);
        if (!cancelled) {
          setPasteHotkeyMode(DEFAULT_PASTE_HOTKEY_MODE);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isTauriEnvironment()) {
      return;
    }

    void Promise.resolve(
      setSettingApi("pi_auto_append_combo_space", String(autoAppendComboSpace))
    ).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync pi_auto_append_combo_space:", error);
    });
  }, [autoAppendComboSpace]);

  useEffect(() => {
    if (!isTauriEnvironment()) {
      contentItemTooltipSyncReadyRef.current = false;
      return;
    }

    let cancelled = false;
    const fallbackEnabled = useAppStore.getState().contentItemTooltipEnabled;

    void getSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY)
      .then((value) => {
        if (cancelled) {
          return;
        }

        if (value === null) {
          contentItemTooltipSyncReadyRef.current = true;
          void setSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY, String(fallbackEnabled)).catch(
            (error) => {
              console.error("[useDesktopSettings] Failed to seed content tooltip setting:", error);
            }
          );
          return;
        }

        setContentItemTooltipEnabled(normalizeStoredBoolean(value, fallbackEnabled));
        contentItemTooltipSyncReadyRef.current = true;
      })
      .catch((error) => {
        console.error("[useDesktopSettings] Failed to load content tooltip setting:", error);
        contentItemTooltipSyncReadyRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, [setContentItemTooltipEnabled]);

  useEffect(() => {
    if (!isTauriEnvironment() || !contentItemTooltipSyncReadyRef.current) {
      return;
    }

    void setSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY, String(contentItemTooltipEnabled)).catch(
      (error) => {
        console.error("[useDesktopSettings] Failed to sync content tooltip setting:", error);
      }
    );
  }, [contentItemTooltipEnabled]);

  useEffect(() => {
    return syncLaunchAtStartupFromBackend();
  }, [syncLaunchAtStartupFromBackend]);

  useEffect(() => {
    return syncPasteHotkeyModeFromBackend();
  }, [syncPasteHotkeyModeFromBackend]);

  useEffect(() => {
    localStorage.setItem(LAUNCH_AT_STARTUP_CACHE_KEY, String(launchAtStartupEnabled));
  }, [launchAtStartupEnabled]);

  useEffect(() => {
    const handleSettingsSync = () => {
      const state = useAppStore.getState();
      applyThemeToDocument(state.theme);

      if (!isTauriEnvironment()) {
        return;
      }

      void setSettingApi("pi_auto_append_combo_space", String(state.autoAppendComboSpace)).catch(
        (error) => {
          console.error(
            "[useDesktopSettings] Failed to sync pi_auto_append_combo_space after settings close:",
            error
          );
        }
      );

      void getAutostartEnabledApi()
        .then((enabled) => {
          setLaunchAtStartupEnabled(enabled);
          setIsLaunchAtStartupAvailable(true);
        })
        .catch((error) => {
          console.error(
            "[useDesktopSettings] Failed to sync Launch at Startup setting after settings close:",
            error
          );
          setIsLaunchAtStartupAvailable(false);
        });

      void getSettingApi(PASTE_HOTKEY_MODE_SETTING_KEY)
        .then((value) => {
          setPasteHotkeyMode(normalizePasteHotkeyMode(value));
        })
        .catch((error) => {
          console.error(
            "[useDesktopSettings] Failed to sync paste hotkey mode after settings close:",
            error
          );
          setPasteHotkeyMode(DEFAULT_PASTE_HOTKEY_MODE);
        });

      void getSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY)
        .then((value) => {
          const fallbackEnabled = useAppStore.getState().contentItemTooltipEnabled;

          if (value === null) {
            void setSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY, String(fallbackEnabled)).catch(
              (error) => {
                console.error(
                  "[useDesktopSettings] Failed to seed content tooltip setting after settings close:",
                  error
                );
              }
            );
            return;
          }

          setContentItemTooltipEnabled(normalizeStoredBoolean(value, fallbackEnabled));
        })
        .catch((error) => {
          console.error(
            "[useDesktopSettings] Failed to sync content tooltip setting after settings close:",
            error
          );
        });
    };

    window.addEventListener(SETTINGS_SYNC_EVENT, handleSettingsSync as EventListener);
    return () => {
      window.removeEventListener(SETTINGS_SYNC_EVENT, handleSettingsSync as EventListener);
    };
  }, [setContentItemTooltipEnabled]);

  const handleLaunchAtStartupToggle = useCallback(() => {
    const nextEnabled = !launchAtStartupEnabled;
    setLaunchAtStartupEnabled(nextEnabled);

    if (!isTauriEnvironment()) {
      return;
    }

    const requestSeq = ++launchAtStartupToggleRequestSeqRef.current;
    void setAutostartEnabledApi(nextEnabled)
      .then((effectiveEnabled) => {
        if (requestSeq !== launchAtStartupToggleRequestSeqRef.current) {
          return;
        }

        setLaunchAtStartupEnabled(effectiveEnabled);
        setIsLaunchAtStartupAvailable(true);
      })
      .catch((error) => {
        if (requestSeq !== launchAtStartupToggleRequestSeqRef.current) {
          return;
        }

        console.error("[useDesktopSettings] Failed to toggle Launch at Startup:", error);
        setLaunchAtStartupEnabled(!nextEnabled);
        showAppNotice("Failed to update Launch at Startup setting.", "error");
      });
  }, [launchAtStartupEnabled, showAppNotice]);

  const handlePasteHotkeyModeChange = useCallback(
    (mode: PasteHotkeyMode) => {
      const previousMode = pasteHotkeyMode;
      setPasteHotkeyMode(mode);

      if (!isTauriEnvironment()) {
        return;
      }

      void setSettingApi(PASTE_HOTKEY_MODE_SETTING_KEY, mode).catch((error) => {
        console.error("[useDesktopSettings] Failed to update paste hotkey mode:", error);
        setPasteHotkeyMode(previousMode);
        showAppNotice("Failed to update paste shortcut mode.", "error");
      });
    },
    [pasteHotkeyMode, showAppNotice]
  );

  return {
    handleLaunchAtStartupToggle,
    handlePasteHotkeyModeChange,
    isLaunchAtStartupAvailable,
    launchAtStartupEnabled,
    pasteHotkeyMode,
  };
}
