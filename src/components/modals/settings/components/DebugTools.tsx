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
  const onAudioRecordingMaxEntriesBlur = () => {
    if (prefs.audioRecordingMaxEntries == null) {
      void savePrefs({ ...prefs, audioRecordingMaxEntries: 200 });
    }
  };

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle className="mb-4">{t("settings.debug.title")}</SectionTitle>
      <div className={`${STYLES.aiCardInner} space-y-2`}>
        <SettingRow label={t("settings.recording.recordAudioForDebugLabel")} contentClassName="justify-end">
          <Toggle on={prefs.recordAudioForDebug} onToggle={onRecordAudioForDebugChange} />
        </SettingRow>
        <SettingRow label={t("settings.recording.audioRecordingMaxEntriesLabel")} contentClassName="justify-end">
          <input
            type="number"
            min={1}
            max={200}
            placeholder={t("settings.recording.audioRecordingMaxEntriesPlaceholder")}
            value={prefs.audioRecordingMaxEntries ?? ""}
            onChange={(e) => onAudioRecordingMaxEntriesChange(e.target.value)}
            onBlur={onAudioRecordingMaxEntriesBlur}
            className={`${STYLES.aiInput} !w-full`}
            disabled={!prefs.recordAudioForDebug}
          />
        </SettingRow>
      </div>
    </div>
  );
}
