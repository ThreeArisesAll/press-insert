// savedEvent.ts — unified "saved / failed" event channel across components.
//
// Emit: call emitSaved(...) whenever any component saves successfully or fails.
// Listen: root container (Settings / Translation / SelectionAsk) subscribes via useSavedToastListener,
//   feeds state to <SavedToast>, pill floats in the top-right corner.
//
// Uses DOM CustomEvent (rather than React Context) so that deep leaf components like
// CredentialField / ProviderTools don't need to thread the dispatcher through props.
// Follows the same convention as NAVIGATE_LOCAL_ASR_EVENT.

import { useEffect, useState } from "react";

export const SAVED_TOAST_EVENT = "pressinsert:saved-toast";

export type SavedToastEventState = "saving" | "saved" | "failed";

export interface SavedToastDetail {
  state: SavedToastEventState;
  message: string;
}

export function emitSaved(state: SavedToastEventState, message: string): void {
  window.dispatchEvent(new CustomEvent<SavedToastDetail>(SAVED_TOAST_EVENT, { detail: { state, message } }));
}

interface ToastSnapshot {
  state: "idle" | SavedToastEventState;
  message: string;
}

const IDLE_SNAPSHOT: ToastSnapshot = { state: "idle", message: "" };

/**
 * Subscribe to saved-toast events, auto-manage the "return to idle 1.6s after non-saving state" logic.
 * Saving state stays visible until the next event overwrites it (prevents saving indicator
 * from disappearing mid long-running tasks).
 */
export function useSavedToastListener(): ToastSnapshot {
  const [snapshot, setSnapshot] = useState<ToastSnapshot>(IDLE_SNAPSHOT);
  useEffect(() => {
    let timer: number | null = null;
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<SavedToastDetail>).detail;
      if (!detail) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      setSnapshot({ state: detail.state, message: detail.message });
      if (detail.state !== "saving") {
        timer = window.setTimeout(() => {
          setSnapshot(IDLE_SNAPSHOT);
          timer = null;
        }, 1600);
      }
    };
    window.addEventListener(SAVED_TOAST_EVENT, handle);
    return () => {
      window.removeEventListener(SAVED_TOAST_EVENT, handle);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);
  return snapshot;
}
