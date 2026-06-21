import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "./Atoms";
import { SettingsSwitch } from "../components/ui/SettingsSwitch";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { formatComboLabel } from "../lib/hotkey";
import type { UserPreferences } from "../lib/types";

export function SelectionQA({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const { prefs, refresh, updatePrefs: savePrefs } = useHotkeySettings();
  const recordHotkeyLabel = prefs ? formatComboLabel(prefs.dictationHotkey) : "Hotkey";

  const persistPrefs = async (resolveNext: (current: UserPreferences) => UserPreferences, failureMessage: string) => {
    try {
      await savePrefs(resolveNext);
      return true;
    } catch (error) {
      console.error("[selection-ask] failed to save preferences", error);
      console.error("[selection-ask]", failureMessage);
      await refresh().catch((refreshError) => {
        console.warn("[selection-ask] failed to refresh preferences after save error", refreshError);
      });
      return false;
    }
  };

  if (!prefs) {
    return (
      <>
        {!hideHeader && <PageHeader title={t("SelectionQA.title")} />}
        <Card>
          <div className="text-xs text-foreground-variant">{t("common.loading")}</div>
        </Card>
      </>
    );
  }

  const onSaveHistoryChange = (qaSaveHistory: boolean) => {
    void persistPrefs((current) => ({ ...current, qaSaveHistory }), t("SelectionQA.save.historySaveFailed"));
  };

  const currentLabel = formatComboLabel(prefs.qaHotkey);

  return (
    <>
      {!hideHeader && <PageHeader title={t("SelectionQA.title")} />}

      <div className="flex flex-col gap-4">
        <SettingsSwitch
          className="!bg-background !border-0"
          title={t("SelectionQA.history.title")}
          description={t("SelectionQA.history.desc")}
          checked={prefs.qaSaveHistory}
          onToggle={() => onSaveHistoryChange(!prefs.qaSaveHistory)}
        />

        <Card className="!bg-surface-variant !border-0">
          <ol className="text-xs space-y-2 text-foreground">
            <li>- {t("SelectionQA.howto.step1", { hotkey: currentLabel })}</li>
            <li>- {t("SelectionQA.howto.step2")}</li>
            <li>- {t("SelectionQA.howto.step3", { recordHotkey: recordHotkeyLabel })}</li>
            <li>- {t("SelectionQA.howto.step4", { recordHotkey: recordHotkeyLabel })}</li>
            <li>- {t("SelectionQA.howto.step5", { escape: "Esc" })}</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
