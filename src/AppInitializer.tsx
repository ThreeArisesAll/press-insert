import { useEffect } from "react";
import { useWindowBehaviorSync } from "./hooks/useWindowBehaviorSync";
import { useDesktopSettings } from "./hooks/useDesktopSettings";
import { useTauriEventListener } from "./hooks/useTauriEventListener";
import { useSelectionStore, useNotificationStore } from "./store";
import i18n from "./i18n";
import { checkTauriInternals } from "./utils/tauriEnvironment";
import { startDirectInsertTemplateRequests } from "./utils/directInsertTemplateBridge";
import { playSound } from "./utils/sound";
import {
  EVENT_PI_LOOKUP_FAILED,
  EVENT_PI_INSERT_SUCCESS,
  EVENT_PI_DIRECT_INSERT_CLEARED,
  EVENT_PI_LISTENER_DIED,
  EVENT_CLIPBOARD_IMAGE_SKIPPED,
  EVENT_CLIPBOARD_RESTORE_FAILED,
} from "./constants/tauriEvents";

interface AppInitializerProps {
  children: React.ReactNode;
  isSearchActive: boolean;
}

export function handleClipboardRestoreFailed(payload: unknown): void {
  const message =
    typeof payload === "string" && payload.trim().length > 0 ?
      payload
    : "Unable to restore the clipboard after insertion. The inserted content may still be on the clipboard.";
  useNotificationStore.getState().enqueue({ message, type: "error" });
  playSound("/sounds/cancel-2.mp3");
}

export function AppInitializer({ children, isSearchActive }: AppInitializerProps) {
  useWindowBehaviorSync();
  useDesktopSettings();

  const isTauri = checkTauriInternals();

  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const clearOrderedSelection = useSelectionStore((state) => state.clearSelection);

  useEffect(() => {
    const expectedScope = isSearchActive ? "search-results" : "content-list";
    if (selectionScope !== null && selectionScope !== expectedScope) {
      clearOrderedSelection();
    }
  }, [clearOrderedSelection, isSearchActive, selectionScope]);

  useEffect(() => {
    if (!isTauri) {
      return;
    }
    let disposed = false;
    let stop: (() => void) | null = null;
    void startDirectInsertTemplateRequests().then(
      (cleanup) => {
        if (disposed) {
          cleanup();
        } else {
          stop = cleanup;
        }
      },
      (error) => {
        console.error("[AppInitializer] Failed to start Direct Insert template requests:", error);
      },
    );
    return () => {
      disposed = true;
      stop?.();
    };
  }, [isTauri]);

  useTauriEventListener<string>(
    EVENT_PI_LOOKUP_FAILED,
    (event) => {
      const message =
        typeof event.payload === "string" && event.payload.trim().length > 0 ?
          event.payload
        : "Unable to resolve *-/--/=- trigger content.";
      useNotificationStore.getState().enqueue({ message, type: "error" });
      playSound("/sounds/cancel-2.mp3");
    },
    {
      enabled: isTauri,
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_LOOKUP_FAILED:", error);
      },
    },
  );

  useTauriEventListener(
    EVENT_PI_DIRECT_INSERT_CLEARED,
    () => {
      playSound("/sounds/cancel-2.mp3");
    },
    {
      enabled: isTauri,
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_DIRECT_INSERT_CLEARED:", error);
      },
    },
  );

  useTauriEventListener(
    EVENT_PI_INSERT_SUCCESS,
    () => {
      playSound("/sounds/success-2.mp3");
    },
    {
      enabled: isTauri,
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_INSERT_SUCCESS:", error);
      },
    },
  );

  useTauriEventListener(
    EVENT_PI_LISTENER_DIED,
    () => {
      useNotificationStore
        .getState()
        .enqueue({
          message: "Direct Insert has stopped working due to an internal error. Please restart the app to restore it.",
          type: "error",
        });
      playSound("/sounds/cancel-2.mp3");
    },
    {
      enabled: isTauri,
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_LISTENER_DIED:", error);
      },
    },
  );

  useTauriEventListener(
    EVENT_CLIPBOARD_IMAGE_SKIPPED,
    () => {
      useNotificationStore.getState().enqueue({ message: i18n.t("common.clipboardImageSkipped"), type: "info" });
    },
    {
      enabled: isTauri,
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_CLIPBOARD_IMAGE_SKIPPED:", error);
      },
    },
  );

  useTauriEventListener<string>(
    EVENT_CLIPBOARD_RESTORE_FAILED,
    (event) => {
      handleClipboardRestoreFailed(event.payload);
    },
    {
      enabled: isTauri,
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_CLIPBOARD_RESTORE_FAILED:", error);
      },
    },
  );

  return <>{children}</>;
}
