import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

import { useTauriEventListener } from "./useTauriEventListener";
import { EVENT_WINDOW_BEHAVIOR_CHANGED } from "../constants/tauriEvents";
import type { WindowBehavior } from "../types";

const VALID_WINDOW_BEHAVIORS = ["normal", "minimize", "always-on-top"] as const;

function isValidWindowBehavior(value: string): value is WindowBehavior {
  return VALID_WINDOW_BEHAVIORS.includes(value as WindowBehavior);
}

async function syncFromBackend(): Promise<void> {
  try {
    const mode = await invoke<string>("get_window_behavior");
    if (!isValidWindowBehavior(mode)) {
      throw new Error(`Invalid window behavior mode from backend: ${mode}`);
    }
    useUiPreferencesStore.setState({ windowBehavior: mode });
  } catch (error) {
    console.error("[useWindowBehaviorSync] Failed to sync window behavior:", error);
  }
}

export function useWindowBehaviorSync(): void {
  const isInitializedRef = useRef(false);

  useTauriEventListener<WindowBehavior>(
    EVENT_WINDOW_BEHAVIOR_CHANGED,
    (event) => {
      useUiPreferencesStore.setState({ windowBehavior: event.payload });
    },
    { onError: (error) => console.error("[useWindowBehaviorSync] Failed to setup listener:", error) },
  );

  useEffect(() => {
    if (isInitializedRef.current) {
      return;
    }
    isInitializedRef.current = true;

    void syncFromBackend();
  }, []);
}
