import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

const audioCache = new Map<string, HTMLAudioElement>();

let lastPlayedSoundPath: string | null = null;
let playCounter = 0;

export function getLastPlayedSoundPath(): string | null {
  return lastPlayedSoundPath;
}

/**
 * Monotonic counter incremented on every actually-played sound. Used to tell
 * whether a sound was played *during a specific interval* (e.g. a modal's open
 * lifetime) — unlike `lastPlayedSoundPath`, which is a stale global shared
 * across the whole app.
 */
export function getPlayCounter(): number {
  return playCounter;
}

function getOrCreateAudio(path: string): HTMLAudioElement {
  let audio = audioCache.get(path);
  if (!audio) {
    audio = new Audio(path);
    audio.preload = "auto";
    audioCache.set(path, audio);
  }
  return audio;
}

/**
 * Play a sound effect file. Fire-and-forget: errors are silently swallowed
 * so a missing or malformed file never disrupts the caller.
 *
 * Calling again while the same sound is still playing restarts it from the
 * beginning — suitable for rapid key presses.
 */
export function playSound(path: string): void {
  if (!useUiPreferencesStore.getState().soundEnabled) return;
  try {
    lastPlayedSoundPath = path;
    playCounter += 1;
    const audio = getOrCreateAudio(path);
    audio.currentTime = 0;
    audio.play().catch((err) => {
      console.error("[Sound] Failed to play:", path, err);
    });
  } catch {
    /* non-critical — ignore */
  }
}
