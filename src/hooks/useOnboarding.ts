/**
 * useOnboarding Hook
 *
 * Checks accessibility + microphone permissions on mount.
 * Returns `showOnboarding: true` while either permission is missing,
 * and a `dismiss` callback to proceed to the main app.
 *
 * In non-Tauri environments, always returns `showOnboarding: false`.
 */

import { useCallback, useEffect, useState } from "react";
import { checkAccessibilityPermission, checkMicrophonePermission } from "../lib/ipc";
import type { PermissionStatus } from "../lib/types";
import { isTauriEnvironment } from "../utils/tauriEnvironment";

function isGranted(status: PermissionStatus): boolean {
  return status === "granted" || status === "notApplicable";
}

export function useOnboarding() {
  const [showOnboarding, setShowOnboarding] = useState(() => isTauriEnvironment());
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isTauriEnvironment()) return;

    let cancelled = false;

    const check = async () => {
      const [a, m] = await Promise.all([checkAccessibilityPermission(), checkMicrophonePermission()]);
      if (cancelled) return;
      if (isGranted(a) && isGranted(m)) {
        setShowOnboarding(false);
      }
    };

    check();

    // Re-check periodically (Onboarding component also polls, but this ensures
    // the gate stays in sync even if the user grants permission from System Settings
    // while the app is in the background).
    const id = window.setInterval(check, 1000);

    // Re-check when the user switches back from System Settings.
    const onFocus = () => check();
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const dismiss = useCallback(() => {
    setDismissed(true);
    setShowOnboarding(false);
  }, []);

  return { showOnboarding: showOnboarding && !dismissed, dismiss };
}
