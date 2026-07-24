import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { isTauri } from "../../../../lib/ipc";
import { errorMessage } from "../../../../utils/errors";
import { Toggle } from "../../ui/Toggle";
import { STYLES } from "../constants";

export async function autostartIsEnabled(): Promise<boolean> {
  return invoke<boolean>("plugin:autostart|is_enabled");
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
      await invoke(next ? "plugin:autostart|enable" : "plugin:autostart|disable");
      window.dispatchEvent(new CustomEvent("autostart:changed", { detail: { enabled: next } }));
    } catch (err) {
      console.error("[autostart] toggle failed", err);
      setEnabled(!next);
      setError(errorMessage(err));
    }
  };

  return (
    <div className={`${STYLES.aiCard} flex items-center justify-between`}>
      <div className="min-w-0">
        <p className="text-xs text-foreground">{t("settings.recording.startupAtBoot")}</p>
        <p className="text-xs text-foreground-variant mt-1">{t("settings.recording.startupAtBootDesc")}</p>
        {error && (
          <p className="text-xs text-destructive mt-2">
            {t("settings.recording.startupAtBootError", { message: error })}
          </p>
        )}
      </div>
      {loaded && <Toggle on={enabled} onToggle={() => void onToggle(!enabled)} />}
    </div>
  );
}
