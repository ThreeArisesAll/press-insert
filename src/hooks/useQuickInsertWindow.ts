/**
 * useQuickInsertWindow Hook
 *
 * Handles quick insert functionality:
 * - Listen for Tauri shortcut events (Insert key)
 * - Handle window show/hide
 * - Handle ESC key to cancel
 * - Enter confirm is handled by useQuickInsertKeyHandler
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { useAppStore } from "../store/useAppStore";
import type { CopyPasteResult } from "../api/tauri";
import { executeContentInsert } from "../utils/insertExecution";
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import { playSound } from "../utils/sound";

// ============================================================================
// Type Definitions
// ============================================================================

/**
 * Foreground window info
 */
export interface ForegroundWindowInfo {
  window_title: string | null;
  process_name: string | null;
  window_handle: string | null;
  focus_handle: string | null;
}

/**
 * Quick insert state
 */
export type QuickInsertState = "hidden" | "showing" | "visible" | "hiding";

/**
 * Hook configuration options
 */
export interface UseQuickInsertWindowOptions {
  /** Callback when Insert key is pressed */
  onInsertPressed?: () => void;
  /** Callback after window is shown */
  onWindowShown?: (previousWindow: ForegroundWindowInfo) => void;
  /** Callback after window is hidden */
  onWindowHidden?: () => void;
  /** Callback after content is inserted */
  onContentInserted?: (result: CopyPasteResult) => void;
  /** Whether shortcuts are enabled */
  enabled?: boolean;
}

/**
 * Hook return value
 */
export interface UseQuickInsertWindowReturn {
  /** Current state */
  state: QuickInsertState;
  /** Foreground window info */
  foregroundWindow: ForegroundWindowInfo | null;
  /** Previous application window info */
  previousWindow: ForegroundWindowInfo | null;
  /** Show insert window. Resolves true on success, false on failure. */
  showWindow: () => Promise<boolean>;
  /** Hide insert window */
  hideWindow: () => Promise<void>;
  /** Copy and paste content */
  copyAndPasteContent: (contentId: number) => Promise<CopyPasteResult>;
  /** Whether processing */
  isProcessing: boolean;
}

const INSERT_LISTENER_RETRY_DELAY_MS = 1000;
const WINDOW_STATE_TRANSITION_DELAY_MS = 200;

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Quick insert window Hook
 *
 * @example
 * ```tsx
 * const quickInsert = useQuickInsertWindow({
 *   onWindowShown: (prevWindow) => {
 *     console.log('Window shown, previous app:', prevWindow.window_title);
 *   },
 *   onContentInserted: (result) => {
 *     if (result.needs_manual_paste) {
 *       toast.info(result.message);
 *     }
 *   },
 * });
 * ```
 */
export function useQuickInsertWindow(options: UseQuickInsertWindowOptions = {}): UseQuickInsertWindowReturn {
  const { onInsertPressed, onWindowShown, onWindowHidden, onContentInserted, enabled = true } = options;

  // State
  const [state, setState] = useState<QuickInsertState>("hidden");
  const [foregroundWindow, setForegroundWindow] = useState<ForegroundWindowInfo | null>(null);
  const [previousWindow, setPreviousWindow] = useState<ForegroundWindowInfo | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const inputMode = useAppStore((state) => state.inputMode);

  // Refs
  const stateTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const listenerRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const isMountedRef = useRef(true);
  const unlistenRef = useRef<(() => void) | null>(null);

  // Cleanup timers and event listeners
  useEffect(() => {
    return () => {
      if (stateTimeoutRef.current) {
        clearTimeout(stateTimeoutRef.current);
      }
      if (listenerRetryTimeoutRef.current) {
        clearTimeout(listenerRetryTimeoutRef.current);
      }
      isMountedRef.current = false;
      // Cleanup event listeners
      if (unlistenRef.current) {
        unlistenRef.current();
        unlistenRef.current = null;
      }
    };
  }, []);

  /**
   * Show insert window
   */
  const showWindow = useCallback(async (): Promise<boolean> => {
    if (!enabled || !isMountedRef.current) return false;

    try {
      setState("showing");

      // Call backend command to show window
      const prevWindow: ForegroundWindowInfo = await invoke("show_insert_window");

      if (!isMountedRef.current) return false;

      setPreviousWindow(prevWindow);
      setForegroundWindow(prevWindow);

      // Set to visible after 200ms animation
      stateTimeoutRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setState("visible");
          onWindowShown?.(prevWindow);
        }
      }, WINDOW_STATE_TRANSITION_DELAY_MS);

      return true;
    } catch (error) {
      console.error("Failed to show insert window:", error);
      setState("hidden");
      return false;
    }
  }, [enabled, onWindowShown]);

  /**
   * Hide insert window
   */
  const hideWindow = useCallback(async (): Promise<void> => {
    if (!isMountedRef.current) return;

    try {
      setState("hiding");

      // Call backend command to hide window
      await invoke("hide_insert_window");

      // Set to hidden after 200ms animation
      stateTimeoutRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setState("hidden");
          setForegroundWindow(null);
          onWindowHidden?.();
        }
      }, WINDOW_STATE_TRANSITION_DELAY_MS);
    } catch (error) {
      console.error("Failed to hide insert window:", error);
      setState("hidden");
    }
  }, [onWindowHidden]);

  /**
   * Copy and paste content
   */
  const copyAndPasteContent = useCallback(
    async (contentId: number): Promise<CopyPasteResult> => {
      if (!isMountedRef.current) {
        return { success: false, message: "Component unmounted", needs_manual_paste: false };
      }

      setIsProcessing(true);

      try {
        const result = await executeContentInsert(contentId, {
          cancelledResult: { success: false, message: "Insertion canceled.", needs_manual_paste: false },
        });
        if (!result) {
          return { success: false, message: "Insertion canceled.", needs_manual_paste: false };
        }

        if (isMountedRef.current) {
          onContentInserted?.(result);
        }

        return result;
      } catch (error) {
        console.error("Failed to copy and paste content:", error);
        // Sanitize error message to avoid exposing sensitive system information
        const errorMessage = error instanceof Error ? error.message : "An unexpected error occurred";
        const errorResult: CopyPasteResult = {
          success: false,
          message: `Copy failed: ${errorMessage}`,
          needs_manual_paste: true,
        };
        if (isMountedRef.current) {
          onContentInserted?.(errorResult);
        }
        return errorResult;
      } finally {
        if (isMountedRef.current) {
          setIsProcessing(false);
        }
      }
    },
    [onContentInserted],
  );

  // Listen for Insert key events
  useEffect(() => {
    let isActive = true;

    function clearRetryTimeout(): void {
      if (listenerRetryTimeoutRef.current) {
        clearTimeout(listenerRetryTimeoutRef.current);
        listenerRetryTimeoutRef.current = undefined;
      }
    }

    function cleanupInsertListener(): void {
      if (unlistenRef.current) {
        unlistenRef.current();
        unlistenRef.current = null;
      }
    }

    if (!enabled) {
      clearRetryTimeout();
      cleanupInsertListener();
      return () => {
        isActive = false;
      };
    }

    function scheduleRetry(): void {
      if (!isActive || !enabled) {
        return;
      }

      clearRetryTimeout();
      listenerRetryTimeoutRef.current = setTimeout(() => {
        void setupListener();
      }, INSERT_LISTENER_RETRY_DELAY_MS);
    }

    async function setupListener(): Promise<void> {
      try {
        const unlisten = await listen<unknown>("insert_key_pressed", async () => {
          onInsertPressed?.();

          // Show window first — never block this
          const shown = await showWindow();

          // Only play sound on successful window show
          if (shown) {
            requestAnimationFrame(() => {
              playSound(new URL("../sounds/success-1.mp3", import.meta.url).href);
            });
          }
        });

        if (!isActive) {
          // Effect was cleaned up before listener registration completed.
          unlisten();
          return;
        }

        // Ensure only one active listener instance.
        cleanupInsertListener();
        clearRetryTimeout();
        unlistenRef.current = unlisten;
      } catch (error) {
        // Check if in Tauri environment
        const isTauri = isTauriEnvironment();

        if (!isTauri) {
          // Pure browser environment, not an error
          console.warn("[Dev] Running in browser mode (not Tauri) - Insert key listener not available");
          return;
        }

        // Tauri environment but listener failed - this is a real error
        console.error("Failed to setup insert key listener in Tauri environment:", error);

        // Listener registration can fail transiently during app bootstrap.
        // Retry to avoid permanent shortcut failure for the current session.
        scheduleRetry();
      }
    }

    void setupListener();

    return () => {
      isActive = false;
      clearRetryTimeout();
      cleanupInsertListener();
    };
  }, [enabled, onInsertPressed, showWindow]);

  const handleEscToHide = useCallback(
    (event: KeyboardEvent): void => {
      if (state === "hidden" || inputMode !== "normal" || event.key !== "Escape") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      void hideWindow();
    },
    [hideWindow, state, inputMode],
  );

  useGlobalKeydown(handleEscToHide, { enabled, priority: 80 });

  return { state, foregroundWindow, previousWindow, showWindow, hideWindow, copyAndPasteContent, isProcessing };
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Register global shortcut
 */
export async function registerGlobalShortcut(): Promise<boolean> {
  try {
    return await invoke("register_insert_shortcut");
  } catch (error) {
    console.error("Failed to register global shortcut:", error);
    return false;
  }
}

/**
 * Unregister global shortcut
 */
export async function unregisterGlobalShortcut(): Promise<boolean> {
  try {
    return await invoke("unregister_insert_shortcut");
  } catch (error) {
    console.error("Failed to unregister global shortcut:", error);
    return false;
  }
}
