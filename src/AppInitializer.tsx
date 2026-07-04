/**
 * AppInitializer — runs application-level initialization side effects
 *
 * Encapsulates window behavior sync, insert timing logging, selection scope
 * synchronization, and Tauri event listeners. Renders children without
 * adding any DOM elements.
 */

import { useCallback, useEffect } from "react";
import { useWindowBehaviorSync } from "./hooks/useWindowBehaviorSync";
import { useInsertTimingLog } from "./hooks/useInsertTimingLog";
import { useTauriEventListener } from "./hooks/useTauriEventListener";
import { useNotificationStore, useSelectionStore, useTemplateVariablesStore } from "./store";
import { checkPendingTemplateRequests } from "./api";
import { hasTauriEventBridge } from "./utils/tauriEnvironment";
import { handleDirectInsertTemplateValuesRequest } from "./utils/directInsertTemplateBridge";
import { playSound } from "./utils/sound";
import {
  EVENT_PI_LOOKUP_FAILED,
  EVENT_PI_TEMPLATE_VALUES_REQUESTED,
  EVENT_PI_INSERT_SUCCESS,
  EVENT_PI_DIRECT_INSERT_CLEARED,
  EVENT_PI_LISTENER_DIED,
} from "./constants/tauriEvents";

interface AppInitializerProps {
  children: React.ReactNode;
  isSearchActive: boolean;
}

export function AppInitializer({ children, isSearchActive }: AppInitializerProps) {
  useWindowBehaviorSync();
  useInsertTimingLog();

  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const showAppNotice = useCallback(
    (message: string, type: "info" | "error" = "info") => {
      enqueueNotification({ message, type });
    },
    [enqueueNotification],
  );

  // Selection scope sync — clear selection when switching between search and content-list
  const selectionScope = useSelectionStore((state) => state.selectionScope);
  const clearOrderedSelection = useSelectionStore((state) => state.clearSelection);

  useEffect(() => {
    if (isSearchActive) {
      if (selectionScope === "content-list") {
        clearOrderedSelection();
      }
      return;
    }
    if (selectionScope === "search-results") {
      clearOrderedSelection();
    }
  }, [clearOrderedSelection, isSearchActive, selectionScope]);

  // P1-5 fix: Recover template-value requests that were emitted before the
  // event listener registered. On mount, proactively pull any pending requests
  // from the backend and process them through the same handler as live events.
  // The dedup guard in `handleDirectInsertTemplateValuesRequest` prevents
  // double-processing if the event also arrives via the listener.
  useEffect(() => {
    if (!hasTauriEventBridge()) {
      return;
    }
    void (async () => {
      try {
        const pendingRequests = await checkPendingTemplateRequests();
        for (const request of pendingRequests) {
          void handleDirectInsertTemplateValuesRequest(request);
        }
      } catch (error) {
        console.error("[AppInitializer] Failed to check pending template requests:", error);
      }
    })();
  }, []);

  // Tauri event listeners
  useTauriEventListener<string>(
    EVENT_PI_LOOKUP_FAILED,
    (event) => {
      const message =
        typeof event.payload === "string" && event.payload.trim().length > 0 ?
          event.payload
        : "Unable to resolve *-/-- trigger content.";
      showAppNotice(message, "error");
      playSound("/sounds/cancel-2.mp3");
      // A failed direct-insert also implies the backend has torn down its
      // template-values sender; close any in-flight detached popup so the
      // user cannot keep typing into a dialog whose results would be dropped.
      useTemplateVariablesStore.getState().cancelInflightDetached();
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_LOOKUP_FAILED:", error);
      },
    },
  );

  useTauriEventListener(
    EVENT_PI_DIRECT_INSERT_CLEARED,
    () => {
      // Backend removed the trigger token via backspace on a "silent clear"
      // failure (Content ID not found) or the user cancelled the template
      // dialog. Play the cancel sound so the user gets audible feedback
      // that their input was consumed without a notification popup.
      playSound("/sounds/cancel-2.mp3");
      // The pending template job has been cancelled. Close any detached
      // template popup so the user cannot keep typing into a dialog whose
      // results would be silently discarded by the backend.
      useTemplateVariablesStore.getState().cancelInflightDetached();
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_DIRECT_INSERT_CLEARED:", error);
      },
    },
  );

  useTauriEventListener<{ requestId: string; variables: string[] }>(
    EVENT_PI_TEMPLATE_VALUES_REQUESTED,
    (event) => {
      void handleDirectInsertTemplateValuesRequest(event.payload);
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_TEMPLATE_VALUES_REQUESTED:", error);
      },
    },
  );

  useTauriEventListener(
    EVENT_PI_INSERT_SUCCESS,
    () => {
      playSound("/sounds/success-2.mp3");
      // A successful insert (direct, combo, or quick) supersedes any
      // in-flight template popup from a previous trigger. Close it so
      // the user is not left typing into a stale dialog.
      useTemplateVariablesStore.getState().cancelInflightDetached();
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_INSERT_SUCCESS:", error);
      },
    },
  );

  // P2-2 fix: The trigger worker thread exited because the channel sender was
  // dropped (e.g. a listener panic destroyed the PiTriggerRuntime). Direct
  // Insert is now permanently disabled until the app is restarted. Surface a
  // user-facing notification so the user knows to restart, instead of leaving
  // them with silently-ignored triggers and residual trigger tokens.
  useTauriEventListener(
    EVENT_PI_LISTENER_DIED,
    () => {
      showAppNotice(
        "Direct Insert has stopped working due to an internal error. Please restart the app to restore it.",
        "error",
      );
      playSound("/sounds/cancel-2.mp3");
      useTemplateVariablesStore.getState().cancelInflightDetached();
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_LISTENER_DIED:", error);
      },
    },
  );

  return <>{children}</>;
}
