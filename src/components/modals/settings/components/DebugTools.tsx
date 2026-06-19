// Debug Tools: raw audio recording retention for troubleshooting ASR issues.
// recordAudioForDebug extracted from Settings.tsx RecordingSection.
// Error log export moved to settings modal footer as a global support entry.

import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../constants";
import { clamp } from "../utils";
import { SettingRow, SectionTitle } from "./shared";
import { Toggle } from "../../../ui/Toggle";

export function DebugTools() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();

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
      </div>
    </div>
  );
}
