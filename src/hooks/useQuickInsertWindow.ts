/**
 * useQuickInsertWindow Hook
 *
 * Handles quick insert functionality:
 * - Listen for Tauri shortcut events (Insert key / Ctrl+Alt+I)
 * - Handle window show/hide
 * - Handle ESC key to cancel
 * - Enter confirm is handled by useQuickInsertKeyHandler
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { showInsertWindow, hideInsertWindow } from "../api";
import { EVENT_INSERT_KEY_PRESSED } from "../constants/tauriEvents";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { useInputModeStore } from "../store/useInputModeStore";
import { playSound } from "../utils/sound";

// ============================================================================
// Type Definitions
// ============================================================================

/**
 * Hook configuration options
 */
export interface UseQuickInsertWindowOptions {
  /** Callback when Insert key is pressed */
  onInsertPressed?: () => void;
  /** Callback after window is hidden */
  onWindowHidden?: () => void;
  /** Whether shortcuts are enabled */
  enabled?: boolean;
}

/**
 * Hook return value
 */
export interface UseQuickInsertWindowReturn {
  /** Whether the insert window is currently visible */
  isVisible: boolean;
  /** Show insert window. Resolves true on success, false on failure. */
  showWindow: () => Promise<boolean>;
  /** Hide insert window */
  hideWindow: () => Promise<void>;
}

const INSERT_LISTENER_RETRY_DELAY_MS = 1000;

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Quick insert window Hook
 */
export function useQuickInsertWindow(options: UseQuickInsertWindowOptions = {}): UseQuickInsertWindowReturn {
  const { onInsertPressed, onWindowHidden, enabled = true } = options;

  // State
  const [isVisible, setIsVisible] = useState(false);
  const inputMode = useInputModeStore((state) => state.inputMode);

  // Refs
  const isMountedRef = useRef(true);

  // Mark hook as unmounted; showWindow/hideWindow check this to avoid
  // state updates after teardown.
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  /**
   * Show insert window
   */
  const showWindow = useCallback(async (): Promise<boolean> => {
    if (!enabled || !isMountedRef.current) return false;

    try {
      // Call backend command to show window
      await showInsertWindow();

      if (!isMountedRef.current) return false;

      setIsVisible(true);
      return true;
    } catch (error) {
      console.error("Failed to show insert window:", error);
      setIsVisible(false);
      return false;
    }
  }, [enabled]);

  /**
   * Hide insert window
   */
  const hideWindow = useCallback(async (): Promise<void> => {
    if (!isMountedRef.current) return;

    try {
      // Call backend command to hide window
      await hideInsertWindow();

      if (!isMountedRef.current) return;

      setIsVisible(false);
      onWindowHidden?.();
    } catch (error) {
      console.error("Failed to hide insert window:", error);
      setIsVisible(false);
    }
  }, [onWindowHidden]);

  // Listen for Insert key events. Retry on transient registration failure
  // during app bootstrap to avoid permanent shortcut loss for the session.
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let unlisten: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const setup = async (): Promise<void> => {
      try {
        const fn = await listen<unknown>(EVENT_INSERT_KEY_PRESSED, async () => {
          onInsertPressed?.();
          const shown = await showWindow();
          if (shown) {
            requestAnimationFrame(() => {
              playSound("/sounds/success-1.mp3");
            });
          }
        });

        if (cancelled) {
          fn();
          return;
        }

        unlisten?.();
        unlisten = fn;
      } catch (error) {
        console.error("Failed to setup insert key listener:", error);
        if (!cancelled) {
          retryTimer = setTimeout(() => {
            void setup();
          }, INSERT_LISTENER_RETRY_DELAY_MS);
        }
      }
    };

    void setup();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      unlisten?.();
    };
  }, [enabled, onInsertPressed, showWindow]);

  const handleEscToHide = useCallback(
    (event: KeyboardEvent): void => {
      if (!isVisible || inputMode !== "normal" || event.key !== "Escape") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      void hideWindow();
    },
    [hideWindow, isVisible, inputMode],
  );

  useGlobalKeydown(handleEscToHide, { enabled, priority: 80 });

  return { isVisible, showWindow, hideWindow };
}
