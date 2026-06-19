// Advanced → Debug Tools: raw audio recording retention, error log export, and other troubleshooting entry.
// recordAudioForDebug extracted from Settings.tsx RecordingSection;
// error log export migrated from SettingsModal AboutMini — debug-related centralized here.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { exportErrorLog } from "../../../../lib/ipc";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../constants";
import { clamp } from "../utils";
import { SettingRow, SectionTitle } from "./shared";
import { Toggle } from "../../../ui/Toggle";

export function DebugTools() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();
  const [exportStatus, setExportStatus] = useState<"idle" | "busy" | "ok" | "err">("idle");
  const [exportMessage, setExportMessage] = useState<string>("");
  const exportTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
    },
    [],
  );

  const onExportLog = async () => {
    setExportStatus("busy");
    setExportMessage("");
    try {
      const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const target = await exportErrorLog(`press-insert-${ts}.log`);
      if (target == null) {
        setExportStatus("idle");
        return;
      }
      setExportStatus("ok");
      setExportMessage(target);
      if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
      exportTimerRef.current = window.setTimeout(() => setExportStatus("idle"), 4000);
    } catch (err) {
      setExportStatus("err");
      setExportMessage(err instanceof Error ? err.message : String(err));
    }
  };

  if (!prefs) {
    return (
      <div className={STYLES.aiCard}>
        <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
      </div>
    );
  }

  const onRecordAudioForDebugChange = (recordAudioForDebug: boolean) => savePrefs({ ...prefs, recordAudioForDebug });
  // Empty means unlimited, falls back to null → backend uses 200 default.
  const onAudioRecordingMaxEntriesChange = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      void savePrefs({ ...prefs, audioRecordingMaxEntries: null });
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) return;
    void savePrefs({ ...prefs, audioRecordingMaxEntries: clamp(parsed, 1, 200) });
  };

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle>{t("settings.debug.title")}</SectionTitle>
      <div className="space-y-2">
        <SettingRow label={t("settings.recording.recordAudioForDebugLabel")} contentClassName="justify-end">
          <Toggle on={prefs.recordAudioForDebug} onToggle={onRecordAudioForDebugChange} />
        </SettingRow>
        <SettingRow label={t("settings.recording.audioRecordingMaxEntriesLabel")} contentClassName="justify-end">
          <input
            type="number"
            min={1}
            max={200}
            placeholder="200"
            value={prefs.audioRecordingMaxEntries ?? ""}
            onChange={(e) => onAudioRecordingMaxEntriesChange(e.target.value)}
            className={`${STYLES.aiInput} w-20 text-right`}
            disabled={!prefs.recordAudioForDebug}
          />
        </SettingRow>
        <SettingRow label={t("modal.about.exportErrorLog")} contentClassName="justify-end">
          <div className="flex items-center gap-2">
            <button className={STYLES.aiInlineButton} disabled={exportStatus === "busy"} onClick={onExportLog}>
              {exportStatus === "busy" ? t("modal.about.exporting") : t("modal.about.exportErrorLogBtn")}
            </button>
            {exportStatus === "ok" && (
              <span className="text-xs text-secondary truncate max-w-[220px]" title={exportMessage}>
                {t("modal.about.exportSuccess")}
              </span>
            )}
            {exportStatus === "err" && (
              <span className="text-xs text-destructive truncate max-w-[220px]" title={exportMessage}>
                {t("modal.about.exportFailed")}
              </span>
            )}
          </div>
        </SettingRow>
      </div>
    </div>
  );
}
