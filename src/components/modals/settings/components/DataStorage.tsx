import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { useModalStore } from "../../../../store";
import { Search } from "../../../Icon";
import { STYLES } from "../constants";
import { onNullableIntChange, sanitizeNumberInput } from "../utils";
import { SettingRow, SectionTitle } from "./shared";

export function DataStorage() {
  const { t } = useTranslation();
  const { prefs, updatePrefs: savePrefs } = useHotkeySettings();
  const openModal = useModalStore((s) => s.openModal);

  if (!prefs) {
    return (
      <div className={STYLES.aiCard}>
        <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
      </div>
    );
  }

  const onHistoryMaxEntriesChange = (raw: string) =>
    onNullableIntChange(raw, 5, 200, (v) => void savePrefs({ ...prefs, historyMaxEntries: v }));

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle>{t("settings.dataStorage.title")}</SectionTitle>
      <div className="rounded-lg bg-background p-4 border border-border/20 perfect-flat mt-4 space-y-2">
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

      <button
        type="button"
        onClick={() => openModal("findLostFiles")}
        className={`px-3 py-2 mt-4 w-full inline-flex items-center justify-center gap-1 ${STYLES.actionButton} bg-background hover:bg-primary text-foreground border border-border/20 transition-colors duration-200 perfect-flat`}
      >
        <Search className="h-4 w-4" />
        {t("findLostFiles.openButton")}
      </button>
    </div>
  );
}
