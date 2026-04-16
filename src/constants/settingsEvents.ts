export const SETTINGS_SYNC_EVENT = "settings://sync";

export interface SettingsSyncDetail {
  source: "settings-center";
  closedAt: number;
}

export function emitSettingsSyncEvent(): void {
  if (typeof window === "undefined") {
    return;
  }

  const detail: SettingsSyncDetail = {
    source: "settings-center",
    closedAt: Date.now(),
  };
  window.dispatchEvent(new CustomEvent<SettingsSyncDetail>(SETTINGS_SYNC_EVENT, { detail }));
}
