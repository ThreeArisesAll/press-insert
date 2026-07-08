import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { showInsertWindow, hideInsertWindow } from "../api";
import { EVENT_INSERT_KEY_PRESSED } from "../constants/tauriEvents";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { useInputModeStore } from "../store/useInputModeStore";
import { playSound } from "../utils/sound";

export interface UseQuickInsertWindowOptions {
  onInsertPressed?: () => void;
  onWindowHidden?: () => void;
  enabled?: boolean;
}

export interface UseQuickInsertWindowReturn {
  isVisible: boolean;
  showWindow: () => Promise<boolean>;
  hideWindow: () => Promise<void>;
}

const INSERT_LISTENER_RETRY_DELAY_MS = 1000;

export function useQuickInsertWindow(options: UseQuickInsertWindowOptions = {}): UseQuickInsertWindowReturn {
  const { onInsertPressed, onWindowHidden, enabled = true } = options;

  const [isVisible, setIsVisible] = useState(false);
  const inputMode = useInputModeStore((state) => state.inputMode);

  const isMountedRef = useRef(true);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const showWindow = useCallback(async (): Promise<boolean> => {
    if (!enabled || !isMountedRef.current) return false;

    try {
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

  const hideWindow = useCallback(async (): Promise<void> => {
    if (!isMountedRef.current) return;

    try {
      await hideInsertWindow();

      if (!isMountedRef.current) return;

      setIsVisible(false);
      onWindowHidden?.();
    } catch (error) {
      console.error("Failed to hide insert window:", error);
      setIsVisible(false);
    }
  }, [onWindowHidden]);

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
