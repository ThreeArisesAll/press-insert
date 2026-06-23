import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { STYLES } from "../constants";
import { clamp } from "../utils";
import { SettingRow, SectionTitle } from "./shared";

export function DataStorage() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs) {
    return (
      <div className={STYLES.aiCard}>
        <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
      </div>
    );
  }

  const onHistoryRetentionChange = (raw: string) => {
    const parsed = raw === "" ? 0 : Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) return;
    void savePrefs({ ...prefs, historyRetentionDays: clamp(parsed, 0, 365) });
  };
  const onHistoryMaxEntriesChange = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      void savePrefs({ ...prefs, historyMaxEntries: null });
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) return;
    void savePrefs({ ...prefs, historyMaxEntries: clamp(parsed, 5, 200) });
  };

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle>{t("settings.dataStorage.title")}</SectionTitle>
      <div className="rounded-lg bg-background p-4 border border-border/20 perfect-flat mt-4 space-y-2 gap-2">
        <SettingRow label={t("settings.recording.historyRetentionLabel")}>
          <input
            type="number"
            min={0}
            max={365}
            value={prefs.historyRetentionDays}
            onChange={(e) => onHistoryRetentionChange(e.target.value)}
            className={`${STYLES.aiInput} !w-full`}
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
            className={`${STYLES.aiInput} !w-full`}
          />
        </SettingRow>
      </div>
    </div>
  );
}
