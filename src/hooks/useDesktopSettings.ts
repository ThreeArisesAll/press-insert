import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAutostartEnabled as getAutostartEnabledApi,
  getDirectInsertEnabled as getDirectInsertEnabledApi,
  getInsertCapabilityDiagnostics as getInsertCapabilityDiagnosticsApi,
  getSetting as getSettingApi,
  setAutostartEnabled as setAutostartEnabledApi,
  setDirectInsertEnabled as setDirectInsertEnabledApi,
  setSetting as setSettingApi,
  type InsertCapabilityDiagnostics,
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
  isSettingsCenterOpen: boolean;
  showAppNotice: (message: string, type?: "info" | "error") => void;
}

interface UseDesktopSettingsResult {
  handleDirectInsertToggle: () => void;
  handleLaunchAtStartupToggle: () => void;
  handlePasteHotkeyModeChange: (mode: PasteHotkeyMode) => void;
  insertDiagnostics: InsertCapabilityDiagnostics | null;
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
  isSettingsCenterOpen,
  showAppNotice,
}: UseDesktopSettingsOptions): UseDesktopSettingsResult {
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);
  const contentItemTooltipEnabled = useAppStore((state) => state.contentItemTooltipEnabled);
  const directInsertEnabled = useAppStore((state) => state.directInsertEnabled);
  const setContentItemTooltipEnabled = useAppStore((state) => state.setContentItemTooltipEnabled);
  const setDirectInsertEnabled = useAppStore((state) => state.setDirectInsertEnabled);
  const [launchAtStartupEnabled, setLaunchAtStartupEnabled] = useState(() =>
    readStoredBoolean(LAUNCH_AT_STARTUP_CACHE_KEY, false)
  );
  const [isLaunchAtStartupAvailable, setIsLaunchAtStartupAvailable] = useState(false);
  const [insertDiagnostics, setInsertDiagnostics] = useState<InsertCapabilityDiagnostics | null>(
    null
  );
  const [pasteHotkeyMode, setPasteHotkeyMode] =
    useState<PasteHotkeyMode>(DEFAULT_PASTE_HOTKEY_MODE);
  const contentItemTooltipSyncReadyRef = useRef(false);
  const launchAtStartupToggleRequestSeqRef = useRef(0);

  const syncDirectInsertEnabledFromBackend = useCallback(() => {
    if (!isTauriEnvironment()) {
      return;
    }

    let cancelled = false;

    void getDirectInsertEnabledApi()
      .then((enabled) => {
        if (!cancelled) {
          setDirectInsertEnabled(enabled);
        }
      })
      .catch((error) => {
        console.error("[useDesktopSettings] Failed to load Direct Insert setting:", error);
      });

    return () => {
      cancelled = true;
    };
  }, [setDirectInsertEnabled]);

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
    return syncDirectInsertEnabledFromBackend();
  }, [syncDirectInsertEnabledFromBackend]);

  useEffect(() => {
    if (!isTauriEnvironment() || !isSettingsCenterOpen) {
      return;
    }

    let cancelled = false;

    void getInsertCapabilityDiagnosticsApi()
      .then((diagnostics) => {
        if (!cancelled) {
          setInsertDiagnostics(diagnostics);
        }
      })
      .catch((error) => {
        console.error("[useDesktopSettings] Failed to load insert capability diagnostics:", error);
        if (!cancelled) {
          setInsertDiagnostics(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isSettingsCenterOpen]);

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

      void getDirectInsertEnabledApi()
        .then((enabled) => {
          setDirectInsertEnabled(enabled);
        })
        .catch((error) => {
          console.error(
            "[useDesktopSettings] Failed to sync Direct Insert setting after settings close:",
            error
          );
        });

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
  }, [setContentItemTooltipEnabled, setDirectInsertEnabled]);

  const handleDirectInsertToggle = useCallback(() => {
    const nextEnabled = !directInsertEnabled;
    setDirectInsertEnabled(nextEnabled);

    if (!isTauriEnvironment()) {
      return;
    }

    void setDirectInsertEnabledApi(nextEnabled).catch((error) => {
      console.error("[useDesktopSettings] Failed to toggle Direct Insert:", error);
      setDirectInsertEnabled(!nextEnabled);
      showAppNotice("Failed to update Direct Insert setting.", "error");
    });
  }, [directInsertEnabled, setDirectInsertEnabled, showAppNotice]);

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
    handleDirectInsertToggle,
    handleLaunchAtStartupToggle,
    handlePasteHotkeyModeChange,
    insertDiagnostics,
    isLaunchAtStartupAvailable,
    launchAtStartupEnabled,
    pasteHotkeyMode,
  };
}
