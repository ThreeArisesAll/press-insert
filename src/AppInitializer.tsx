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
import { useNotificationStore, useSelectionStore } from "./store";
import { clearContentSelectionInStores } from "./store/selectedContentSync";
import { hasTauriEventBridge } from "./utils/tauriEnvironment";
import { handleDirectInsertTemplateValuesRequest } from "./utils/directInsertTemplateBridge";
import { playSound } from "./utils/sound";
import {
  EVENT_PI_LOOKUP_FAILED,
  EVENT_PI_TEMPLATE_VALUES_REQUESTED,
  EVENT_PI_INSERT_SUCCESS,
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

  // Tauri event listeners
  useTauriEventListener<string>(
    EVENT_PI_LOOKUP_FAILED,
    (event) => {
      const message =
        typeof event.payload === "string" && event.payload.trim().length > 0 ?
          event.payload
        : "Unable to resolve *-/=- trigger content.";
      showAppNotice(message, "error");
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_LOOKUP_FAILED:", error);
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
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for EVENT_PI_INSERT_SUCCESS:", error);
      },
    },
  );

  return <>{children}</>;
}
