/**
 * useOnboarding Hook
 *
 * Checks accessibility + microphone permissions on mount.
 * Returns `showOnboarding: true` while either permission is missing,
 * and a `dismiss` callback to proceed to the main app.
 *
 * In non-Tauri environments, always returns `showOnboarding: false`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { checkAccessibilityPermission, checkMicrophonePermission } from "../lib/ipc";
import type { PermissionStatus } from "../lib/types";
import { checkTauriInternals } from "../utils/tauriEnvironment";

const PERMISSION_POLL_MS = 3000;

function isGranted(status: PermissionStatus): boolean {
  return status === "granted" || status === "notApplicable";
}

export function useOnboarding() {
  const [showOnboarding, setShowOnboarding] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const pollingRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollingRef.current !== null) {
      window.clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!checkTauriInternals()) {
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
    setDismissed(true);
    setShowOnboarding(false);
  }, [stopPolling]);

  return { showOnboarding: showOnboarding && !dismissed, dismiss };
}
