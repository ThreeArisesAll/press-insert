import { useEffect, useRef } from "react";
import { getSetting } from "../api";
import { getLayoutModeWriteSeq, useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { parseUiLayoutMode, UI_LAYOUT_MODE_SETTING_KEY } from "../utils/layoutMode";

/**
 * Hydrates `layoutMode` from `pi.db` `settings` KV (`ui_layout_mode`) on startup so
 * layout preference is shared seamlessly across Windows WPF, Tauri, and Swift macOS.
 */
export function useLayoutModeSync(): void {
  const initializedRef = useRef(false);

  useEffect(() => {
    if (initializedRef.current) {
      return;
    }
    initializedRef.current = true;

    const seqAtStart = getLayoutModeWriteSeq();
    void Promise.resolve(getSetting(UI_LAYOUT_MODE_SETTING_KEY))
      .then((raw) => {
        if (seqAtStart !== getLayoutModeWriteSeq()) {
          return;
        }
        if (typeof raw === "string" && raw.trim().length > 0) {
          useUiPreferencesStore.setState({ layoutMode: parseUiLayoutMode(raw) });
        }
      })
      .catch((error) => {
        console.error("[useLayoutModeSync] Failed to read ui_layout_mode:", error);
      });
  }, []);
}
