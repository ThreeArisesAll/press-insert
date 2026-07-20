import { useEffect } from "react";
import { setSetting as setSettingApi } from "../api";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

// ponytail: backend reads pi_multi_token_separator / pi_multi_token_sentence_end
// on every multi token/direct insert; sync the effective values ("" when disabled)
// on mount + change.
export function useDesktopSettings() {
  const autoAppendMultiTokenSpace = useUiPreferencesStore((state) => state.autoAppendMultiTokenSpace);
  const multiTokenSeparator = useUiPreferencesStore((state) => state.multiTokenSeparator);
  const multiTokenSentenceEnd = useUiPreferencesStore((state) => state.multiTokenSentenceEnd);

  useEffect(() => {
    const effective = autoAppendMultiTokenSpace ? multiTokenSeparator : "";
    void Promise.resolve(setSettingApi("pi_multi_token_separator", effective)).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync pi_multi_token_separator:", error);
    });
  }, [autoAppendMultiTokenSpace, multiTokenSeparator]);

  useEffect(() => {
    const effective = autoAppendMultiTokenSpace ? multiTokenSentenceEnd : "";
    void Promise.resolve(setSettingApi("pi_multi_token_sentence_end", effective)).catch((error) => {
      console.error("[useDesktopSettings] Failed to sync pi_multi_token_sentence_end:", error);
    });
  }, [autoAppendMultiTokenSpace, multiTokenSentenceEnd]);
}
