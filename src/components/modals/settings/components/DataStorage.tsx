import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../constants";
import { onNullableIntChange, sanitizeNumberInput } from "../utils";
import { SettingRow, SectionTitle } from "./shared";

export function DataStorage() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs) {
    return (
      <div className={STYLES.aiCard}>
        <SectionTitle>{t("settings.dataStorage.title")}</SectionTitle>
        <p className="text-xs text-foreground-variant">{t("common.loading")}</p>
      </div>
    );
  }

  const onHistoryMaxEntriesChange = (raw: string) =>
    onNullableIntChange(raw, 5, 200, (v) => void savePrefs({ ...prefs, historyMaxEntries: v }));

  return (
    <div className={`${STYLES.aiCard} space-y-4`}>
      <SectionTitle>{t("settings.dataStorage.title")}</SectionTitle>
      <div className={`${STYLES.aiCardInner} space-y-2`}>
        <SettingRow label={t("settings.recording.historyRetentionLabel")}>
          <input
            type="number"
            min={0}
            max={365}
            value={prefs.historyRetentionDays}
            onChange={(e) =>
              void savePrefs({ ...prefs, historyRetentionDays: sanitizeNumberInput(e.target.value, 0, 365) })
            }
            className={STYLES.aiInput}
          />
        </SettingRow>
        <SettingRow label={t("settings.recording.historyMaxEntriesLabel")}>
          <input
            type="number"
            min={5}
            max={200}
            placeholder="200"
            value={prefs.historyMaxEntries ?? ""}
            onChange={(e) => onHistoryMaxEntriesChange(e.target.value)}
            className={STYLES.aiInput}
          />
        </SettingRow>
      </div>
    </div>
  );
}
