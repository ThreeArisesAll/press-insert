import { useEffect } from "react";
import { startClipboardMonitoring } from "../api";
import { isDesktopE2EMode } from "../utils/desktopE2E";

export function useAppInitialization() {
  useEffect(() => {
    if (!isDesktopE2EMode()) {
      startClipboardMonitoring().catch((error) => {
        console.error("[Init] Failed to start clipboard monitoring:", error);
      });
    }
  }, []);
}
