import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../constants";
import { onNullableIntChange } from "../utils";
import { SettingRow, SectionTitle } from "./shared";
import { Toggle } from "../../ui/Toggle";

export function DebugTools() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs) {
    return (
      <div className={STYLES.aiCard}>
        <SectionTitle>{t("settings.debug.title")}</SectionTitle>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  const onAudioRecordingMaxEntriesChange = (raw: string) =>
    onNullableIntChange(raw, 1, 200, (v) => void savePrefs({ ...prefs, audioRecordingMaxEntries: v }));
  const onAudioRecordingMaxEntriesBlur = () => {
    if (prefs.audioRecordingMaxEntries == null) {
      void savePrefs({ ...prefs, audioRecordingMaxEntries: 200 });
    }
  };

  return (
    <div className={`${STYLES.aiCard} space-y-4`}>
      <SectionTitle>{t("settings.debug.title")}</SectionTitle>
      <div className={`${STYLES.aiCardInner} space-y-2`}>
        <SettingRow label={t("settings.recording.recordAudioForDebugLabel")} contentClassName="justify-end">
          <Toggle
            on={prefs.recordAudioForDebug}
            onToggle={(recordAudioForDebug) => void savePrefs({ ...prefs, recordAudioForDebug })}
          />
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
            className={`${STYLES.aiInput} w-full`}
            disabled={!prefs.recordAudioForDebug}
          />
        </SettingRow>
      </div>
    </div>
  );
}
