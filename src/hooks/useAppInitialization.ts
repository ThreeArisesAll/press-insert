import { useEffect } from "react";
import { useLicenseStore } from "../store/useLicenseStore";
import { startClipboardMonitoring } from "../api";

export function useAppInitialization() {
  const refreshLicenseLifecycle = useLicenseStore((state) => state.refreshLicenseLifecycle);

  useEffect(() => {
    startClipboardMonitoring().catch((error) => {
      console.error("[Init] Failed to start clipboard monitoring:", error);
    });
    void refreshLicenseLifecycle().catch((error) => {
      console.error("[Init] Failed to refresh license lifecycle:", error);
    });
  }, [refreshLicenseLifecycle]);
}
