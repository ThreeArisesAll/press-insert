import { useCallback, useEffect, useRef, useState } from "react";
import { checkAccessibilityPermission, checkMicrophonePermission } from "../api";
import type { PermissionStatus } from "../lib/types";
import { checkTauriInternals } from "../utils/tauriEnvironment";
import { isDesktopE2EMode } from "../utils/desktopE2E";

const PERMISSION_POLL_MS = 3000;

function isGranted(status: PermissionStatus): boolean {
  return status === "granted" || status === "notApplicable";
}

export function useOnboarding() {
  const [showOnboarding, setShowOnboarding] = useState(true);
  const pollingRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollingRef.current !== null) {
      window.clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (isDesktopE2EMode() || !checkTauriInternals()) {
      setShowOnboarding(false);
      return;
    }

    let cancelled = false;

    const check = async (): Promise<boolean> => {
      const [a, m] = await Promise.all([checkAccessibilityPermission(), checkMicrophonePermission()]);
      if (cancelled) return true;
      const allGranted = isGranted(a) && isGranted(m);
      if (allGranted) {
        setShowOnboarding(false);
        stopPolling();
      }
      return allGranted;
    };

    void check().then((allGranted) => {
      if (!cancelled && !allGranted && pollingRef.current === null) {
        pollingRef.current = window.setInterval(() => {
          void check();
        }, PERMISSION_POLL_MS);
      }
    });

    const onFocus = () => {
      if (pollingRef.current !== null) void check();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      stopPolling();
      window.removeEventListener("focus", onFocus);
    };
  }, [stopPolling]);

  const dismiss = useCallback(() => {
    stopPolling();
    setShowOnboarding(false);
  }, [stopPolling]);

  return { showOnboarding, dismiss };
}
