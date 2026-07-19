import { useEffect } from "react";
import { setSetting as setSettingApi } from "../api";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

// ponytail: backend reads pi_multi_token_separator on every multi token/direct insert;
// sync the effective separator ("" when disabled) on mount + change.
export function useDesktopSettings() {
  const autoAppendMultiTokenSpace = useUiPreferencesStore((state) => state.autoAppendMultiTokenSpace);
  const multiTokenSeparator = useUiPreferencesStore((state) => state.multiTokenSeparator);

  useEffect(() => {
    const effective = autoAppendMultiTokenSpace ? multiTokenSeparator : "";
    void Promise.resolve(setSettingApi("pi_multi_token_separator", effective)).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync pi_multi_token_separator:", error);
    });
  }, [autoAppendMultiTokenSpace, multiTokenSeparator]);
}
