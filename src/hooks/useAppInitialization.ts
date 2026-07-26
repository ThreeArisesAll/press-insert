import { useEffect } from "react";
import { useLicenseStore } from "../store/useLicenseStore";
import { startClipboardMonitoring } from "../api";
import { isDesktopE2EMode } from "../utils/desktopE2E";

export function useAppInitialization() {
  const refreshLicenseLifecycle = useLicenseStore((state) => state.refreshLicenseLifecycle);

  useEffect(() => {
    if (!isDesktopE2EMode()) {
      startClipboardMonitoring().catch((error) => {
        console.error("[Init] Failed to start clipboard monitoring:", error);
      });
    }
    void refreshLicenseLifecycle().catch((error) => {
      console.error("[Init] Failed to refresh license lifecycle:", error);
    });
  }, [refreshLicenseLifecycle]);
}
