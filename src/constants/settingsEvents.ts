export const SETTINGS_SYNC_EVENT = "settings://sync";

export function emitSettingsSyncEvent(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new Event(SETTINGS_SYNC_EVENT));
}
