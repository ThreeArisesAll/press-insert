// Autostart toggle row: OS-level startup-at-boot setting.
// Not persisted in prefs: autostart state is owned by the OS (mac LaunchAgent plist /
// windows HKCU\Run), prefs cache would become inconsistent with OS truth. issue #194.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "../../../../lib/ipc";
import { Toggle } from "../../../ui/Toggle";
import { STYLES } from "../constants";

export async function autostartIsEnabled(): Promise<boolean> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("plugin:autostart|is_enabled");
}

async function autostartEnable(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("plugin:autostart|enable");
}

async function autostartDisable(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("plugin:autostart|disable");
}

export function Autostart() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    autostartIsEnabled()
      .then((v: boolean) => {
        if (!cancelled) {
          setEnabled(v);
          setLoaded(true);
        }
      })
      .catch((err: unknown) => {
        console.error("[autostart] isEnabled failed", err);
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onToggle = async (next: boolean) => {
    setEnabled(next);
    setError(null);
    try {
      if (!isTauri) return;
      if (next) await autostartEnable();
      else await autostartDisable();
      window.dispatchEvent(new CustomEvent("autostart:changed", { detail: { enabled: next } }));
    } catch (err) {
      console.error("[autostart] toggle failed", err);
      setEnabled(!next);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={`${STYLES.aiCard} flex items-center justify-between gap-2`}>
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-foreground">{t("settings.recording.startupAtBoot")}</p>
        <p className="text-xs text-foreground-variant">{t("settings.recording.startupAtBootDesc")}</p>
        {error && (
          <p className="text-xs text-destructive leading-normal">
            {t("settings.recording.startupAtBootError", { message: error })}
          </p>
        )}
      </div>
      {loaded && <Toggle on={enabled} onToggle={() => void onToggle(!enabled)} className="cursor-pointer" />}
    </div>
  );
}
