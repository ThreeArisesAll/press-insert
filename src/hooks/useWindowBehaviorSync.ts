/**
 * useWindowBehaviorSync Hook
 *
 * Synchronizes window behavior state between backend and frontend.
 * This is needed because:
 * 1. System tray menu changes happen in backend
 * 2. Events may not be delivered when window is hidden
 * 3. We need to sync state when window becomes visible
 */

import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { useAppStore } from "../store";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import type { WindowBehavior } from "../types";

// Constants
const WINDOW_BEHAVIOR_EVENT = "window-behavior-changed";
const WINDOW_BEHAVIOR_CMD = "get_window_behavior";
const VALID_WINDOW_BEHAVIORS = ["normal", "minimize", "always-on-top"] as const;

/**
 * Type guard to validate window behavior value from backend.
 */
function isValidWindowBehavior(value: string): value is WindowBehavior {
  return VALID_WINDOW_BEHAVIORS.includes(value as WindowBehavior);
}

/**
 * Updates the window behavior in the store.
 * Zustand's setState already handles shallow comparison optimization.
 */
function updateWindowBehavior(newMode: WindowBehavior): void {
  useAppStore.setState({ windowBehavior: newMode });
}

/**
 * Sync window behavior from backend to frontend store.
 */
async function syncFromBackend(): Promise<void> {
  try {
    const mode = await invoke<string>(WINDOW_BEHAVIOR_CMD);
    if (!isValidWindowBehavior(mode)) {
      throw new Error(`Invalid window behavior mode from backend: ${mode}`);
    }
    updateWindowBehavior(mode);
  } catch (error) {
    console.error(
      "[useWindowBehaviorSync] Failed to sync window behavior:",
      error,
    );
  }
}

/**
 * Hook to sync window behavior state from backend
 *
 * This sets up:
 * 1. Event listener for backend changes (tray menu, etc.)
 * 2. Initial sync on mount
 */
export function useWindowBehaviorSync(): void {
  const isInitializedRef = useRef(false);
  const unlistenRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isTauriEnvironment()) {
      return;
    }

    // Prevent multiple initializations (e.g., React StrictMode)
    if (isInitializedRef.current) {
      return;
    }
    isInitializedRef.current = true;

    let disposed = false;

    // Initial sync
    void syncFromBackend();

    // Setup event listener for backend changes
    listen<WindowBehavior>(WINDOW_BEHAVIOR_EVENT, (event) => {
      updateWindowBehavior(event.payload);
    })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        unlistenRef.current = unlisten;
      })
      .catch((error) => {
        console.error(
          "[useWindowBehaviorSync] Failed to setup listener:",
          error,
        );
      });

    // Cleanup
    return () => {
      disposed = true;
      unlistenRef.current?.();
      // Reset to null to prevent memory leaks
      unlistenRef.current = null;
    };
  }, []);
}
