import { useUiPreferencesStore } from "../store/useUiPreferencesStore";

const audioCache = new Map<string, HTMLAudioElement>();

export function playSound(path: string): void {
  if (!useUiPreferencesStore.getState().soundEnabled) return;
  try {
    let audio = audioCache.get(path);
    if (!audio) {
      audio = new Audio(path);
      audio.preload = "auto";
      audioCache.set(path, audio);
    }
    audio.currentTime = 0;
    audio.play().catch((err) => {
      console.error("[Sound] Failed to play:", path, err);
    });
  } catch {}
}
