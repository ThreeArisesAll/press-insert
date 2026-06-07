/**
 * useAppInitialization Hook
 *
 * Handles initialization logic at app startup:
 * - Start clipboard monitoring
 * - Register global shortcuts
 */

import { useEffect, useRef } from "react";
import { useLicenseStore } from "../store/useLicenseStore";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import { startClipboardMonitoring } from "../api/tauri";

/**
 * Initializes app-level subsystems on first mount:
 * 1. Starts clipboard monitoring (if in Tauri environment).
 * 2. Refreshes the license lifecycle.
 *
 * Uses a ref guard (`isInitializedRef`) to prevent duplicate initialization
 * in React StrictMode, which double-invokes effects in development builds.
 * Cleanup resets the guard so initialization can run again on remount.
 */
export function useAppInitialization() {
  // Use ref to track initialization state, avoid repeated initialization in React StrictMode
  const isInitializedRef = useRef(false);
  const refreshLicenseLifecycle = useLicenseStore((state) => state.refreshLicenseLifecycle);

  useEffect(() => {
    // Avoid repeated initialization (especially in StrictMode)
    if (isInitializedRef.current) {
      return;
    }
    isInitializedRef.current = true;

    // Check if in Tauri environment
    if (!isTauriEnvironment()) {
      return;
    }

    // Initialize clipboard monitoring
    const initClipboardMonitoring = async () => {
      try {
        await startClipboardMonitoring();
      } catch (error) {
        console.error("[Init] Failed to start clipboard monitoring:", error);
      }
    };

    // Note: Insert key shortcut is already registered in backend main.rs, no need to re-register here
    initClipboardMonitoring();
    void refreshLicenseLifecycle().catch((error) => {
      console.error("[Init] Failed to refresh license lifecycle:", error);
    });

    // Cleanup function
    return () => {
      isInitializedRef.current = false;
    };
  }, [refreshLicenseLifecycle]);
}
