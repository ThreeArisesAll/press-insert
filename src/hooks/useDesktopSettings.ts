import { useEffect } from "react";
import { setSetting as setSettingApi } from "../api";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

// ponytail: backend reads pi_auto_append_multi_token_space on every multi token/direct insert;
// sync on mount + change. Tooltip pref is frontend-only (Zustand persist), no backend sync needed.
export function useDesktopSettings() {
  const autoAppendMultiTokenSpace = useUiPreferencesStore((state) => state.autoAppendMultiTokenSpace);

  useEffect(() => {
    void Promise.resolve(setSettingApi("pi_auto_append_multi_token_space", String(autoAppendMultiTokenSpace))).catch(
      (error) => {
        console.error("[useDesktopSettings] Failed to sync pi_auto_append_multi_token_space:", error);
      },
    );
  }, [autoAppendMultiTokenSpace]);
}
