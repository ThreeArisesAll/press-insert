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
    "pi://lookup_failed",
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
        console.error("[AppInitializer] Failed to listen for pi://lookup_failed:", error);
      },
    },
  );

  useTauriEventListener<{ requestId: string; variables: string[] }>(
    "pi://template_values_requested",
    (event) => {
      void handleDirectInsertTemplateValuesRequest(event.payload);
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for pi://template_values_requested:", error);
      },
    },
  );

  useTauriEventListener(
    "pi://insert_success",
    () => {
      playSound("/sounds/success-2.mp3");
    },
    {
      enabled: hasTauriEventBridge(),
      onError: (error) => {
        console.error("[AppInitializer] Failed to listen for pi://insert_success:", error);
      },
    },
  );

  return <>{children}</>;
}
