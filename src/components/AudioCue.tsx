import { useEffect, useRef } from "react";
import { isTauri } from "../lib/ipc";
import { playRecordStartCue, primeAudioCue, stopAudioCue } from "../lib/audioCue";
import type { CapsuleState, UserPreferences } from "../lib/types";

interface CapsulePayload {
  state: CapsuleState;
  level?: number;
  message?: string | null;
  insertedChars?: number | null;
  translation?: boolean;
}

export function AudioCueListener() {
  const audioCueEnabledRef = useRef<boolean>(true);
  const prevStateRef = useRef<CapsuleState>("idle" as CapsuleState);

  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    (async () => {
      try {
        const { getSettings } = await import("../lib/ipc");
        const prefs = await getSettings();
        if (!cancelled) audioCueEnabledRef.current = prefs.audioCueOnRecord !== false;
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      listen<UserPreferences>("prefs:changed", (event) => {
        const next = event.payload;
        if (next) audioCueEnabledRef.current = next.audioCueOnRecord !== false;
      })
        .then((fn) => {
          if (!cancelled) unlisten = fn;
        })
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    primeAudioCue();
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      listen<CapsulePayload>("capsule:state", (event) => {
        const state = event.payload.state;
        const prev = prevStateRef.current;
        prevStateRef.current = state;
        if (state === "recording" && prev !== "recording") {
          if (audioCueEnabledRef.current) playRecordStartCue();
        } else if (state !== "recording" && prev === "recording") {
          stopAudioCue();
        }
      })
        .then((fn) => {
          if (!cancelled) unlisten = fn;
        })
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  return null;
}
