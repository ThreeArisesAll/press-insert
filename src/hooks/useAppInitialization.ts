import { useEffect, useRef } from "react";
import { useLicenseStore } from "../store/useLicenseStore";
import { startClipboardMonitoring } from "../api";

export function useAppInitialization() {
  const isInitializedRef = useRef(false);
  const refreshLicenseLifecycle = useLicenseStore((state) => state.refreshLicenseLifecycle);

  useEffect(() => {
    if (isInitializedRef.current) {
      return;
    }
    isInitializedRef.current = true;

    const initClipboardMonitoring = async () => {
      try {
        await startClipboardMonitoring();
      } catch (error) {
        console.error("[Init] Failed to start clipboard monitoring:", error);
      }
    };

    initClipboardMonitoring();
    void refreshLicenseLifecycle().catch((error) => {
      console.error("[Init] Failed to refresh license lifecycle:", error);
    });

    return () => {
      isInitializedRef.current = false;
    };
  }, [refreshLicenseLifecycle]);
}
