import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

const audioCache = new Map<string, HTMLAudioElement>();

let lastPlayedSoundPath: string | null = null;

export function getLastPlayedSoundPath(): string | null {
  return lastPlayedSoundPath;
}

export function getOrCreateAudio(path: string): HTMLAudioElement {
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
    const audio = getOrCreateAudio(path);
    audio.currentTime = 0;
    audio.play().catch((err) => {
      console.error("[Sound] Failed to play:", path, err);
    });
  } catch {
    /* non-critical — ignore */
  }
}
