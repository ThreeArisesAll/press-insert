import { useEffect } from "react";
import { setSetting as setSettingApi } from "../api";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

// ponytail: backend reads pi_auto_append_combo_space on every combo/direct insert;
// sync on mount + change. Tooltip pref is frontend-only (Zustand persist), no backend sync needed.
export function useDesktopSettings() {
  const autoAppendComboSpace = useUiPreferencesStore((state) => state.autoAppendComboSpace);

  useEffect(() => {
    void Promise.resolve(setSettingApi("pi_auto_append_combo_space", String(autoAppendComboSpace))).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync pi_auto_append_combo_space:", error);
    });
  }, [autoAppendComboSpace]);
}
