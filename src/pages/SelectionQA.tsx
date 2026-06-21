import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "./Atoms";
import { SettingsSwitch } from "../components/ui/SettingsSwitch";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { formatComboLabel } from "../lib/hotkey";
import { usePersistPrefs } from "../hooks/usePersistPrefs";

export function SelectionQA({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const { prefs, loading, error, refresh } = useHotkeySettings();
  const persistPrefs = usePersistPrefs("selection-ask");

  const loadingClasses = "cursor-not-allowed opacity-40";
  const secondaryButtonBase = "uppercase rounded-sm bg-secondary hover:bg-primary px-3 py-2 text-foreground";

  if (!prefs) {
    return (
      <>
        {!hideHeader && <PageHeader title={t("SelectionQA.title")} />}
        <Card>
          {error ?
            <div role="alert" className="flex flex-col gap-2">
              <div className="text-sm text-destructive">
                {t("common.settingsLoadFailed")}：{error}
              </div>
              <button
                type="button"
                onClick={() => {
                  void refresh();
                }}
                disabled={loading}
                className={`self-start ${secondaryButtonBase} text-sm ${loading ? loadingClasses : ""}`}
              >
                {loading ? t("common.loading") : t("common.retry")}
              </button>
            </div>
          : <div className="text-sm text-foreground">{t("common.loading")}</div>}
        </Card>
      </>
    );
  }

  const header = !hideHeader && <PageHeader title={t("SelectionQA.title")} />;
  const hotkeyLabel = formatComboLabel(prefs.qaHotkey);
  const recordHotkeyLabel = formatComboLabel(prefs.dictationHotkey);

  return (
    <>
      {header}

      <div className="flex flex-col gap-4">
        <SettingsSwitch
          className="!bg-background !border-0"
          title={t("SelectionQA.history.title")}
          description={t("SelectionQA.history.desc")}
          checked={prefs.qaSaveHistory}
          onToggle={() => {
            void persistPrefs(
              (current) => ({ ...current, qaSaveHistory: !prefs.qaSaveHistory }),
              t("SelectionQA.save.historySaveFailed"),
            );
          }}
        />

        <Card className="!bg-surface-variant !border-0">
          <ol className="text-xs space-y-2 text-foreground">
            <li>- {t("SelectionQA.howto.step1", { hotkey: hotkeyLabel })}</li>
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
