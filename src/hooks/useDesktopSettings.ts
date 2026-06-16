import { useEffect, useRef } from "react";
import { getSetting as getSettingApi, setSetting as setSettingApi } from "../api";
import { SETTINGS_SYNC_EVENT } from "../constants/settingsEvents";
import { applyThemeToDocument } from "../store/useUiPreferencesStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { isTauriEnvironment } from "../utils/tauriEnvironment";

const CONTENT_ITEM_TOOLTIP_SETTING_KEY = "pi_content_item_tooltip_enabled";

function normalizeStoredBoolean(value: string | null | undefined, fallbackValue: boolean): boolean {
  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return fallbackValue;
}

export function useDesktopSettings() {
  const autoAppendComboSpace = useUiPreferencesStore((state) => state.autoAppendComboSpace);
  const contentItemTooltipEnabled = useUiPreferencesStore((state) => state.contentItemTooltipEnabled);
  const setContentItemTooltipEnabled = useUiPreferencesStore((state) => state.setContentItemTooltipEnabled);
  const contentItemTooltipSyncReadyRef = useRef(false);

  useEffect(() => {
    if (!isTauriEnvironment()) {
      return;
    }

    void Promise.resolve(setSettingApi("pi_auto_append_combo_space", String(autoAppendComboSpace))).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync pi_auto_append_combo_space:", error);
    });
  }, [autoAppendComboSpace]);

  useEffect(() => {
    if (!isTauriEnvironment()) {
      contentItemTooltipSyncReadyRef.current = false;
      return;
    }

    let cancelled = false;
    const fallbackEnabled = useUiPreferencesStore.getState().contentItemTooltipEnabled;

    void getSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY)
      .then((value) => {
        if (cancelled) {
          return;
        }

        if (value === null) {
          contentItemTooltipSyncReadyRef.current = true;
          void setSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY, String(fallbackEnabled)).catch((error) => {
            console.error("[useDesktopSettings] Failed to seed content tooltip setting:", error);
          });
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

    void setSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY, String(contentItemTooltipEnabled)).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync content tooltip setting:", error);
    });
  }, [contentItemTooltipEnabled]);

  useEffect(() => {
    const handleSettingsSync = () => {
      const state = useUiPreferencesStore.getState();
      applyThemeToDocument(state.theme);

      if (!isTauriEnvironment()) {
        return;
      }

      void setSettingApi("pi_auto_append_combo_space", String(state.autoAppendComboSpace)).catch((error) => {
        console.error("[useDesktopSettings] Failed to sync pi_auto_append_combo_space after settings close:", error);
      });

      void getSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY)
        .then((value) => {
          const fallbackEnabled = useUiPreferencesStore.getState().contentItemTooltipEnabled;

          if (value === null) {
            void setSettingApi(CONTENT_ITEM_TOOLTIP_SETTING_KEY, String(fallbackEnabled)).catch((error) => {
              console.error("[useDesktopSettings] Failed to seed content tooltip setting after settings close:", error);
            });
            return;
          }

          setContentItemTooltipEnabled(normalizeStoredBoolean(value, fallbackEnabled));
        })
        .catch((error) => {
          console.error("[useDesktopSettings] Failed to sync content tooltip setting after settings close:", error);
        });
    };

    window.addEventListener(SETTINGS_SYNC_EVENT, handleSettingsSync as EventListener);
    return () => {
      window.removeEventListener(SETTINGS_SYNC_EVENT, handleSettingsSync as EventListener);
    };
  }, [setContentItemTooltipEnabled]);
}
