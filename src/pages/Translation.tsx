import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "./Atoms";
import { SelectLite } from "../components/ui/Select";
import { SUPPORTED_LANGUAGES } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { formatComboLabel } from "../lib/hotkey";
import { usePersistPrefs } from "../hooks/usePersistPrefs";

const cardClasses = { plain: "!bg-background !border-0", note: "!bg-surface-variant !border-0" };

const loadingClasses = "cursor-not-allowed opacity-40";
const secondaryButtonBase = "uppercase rounded-sm bg-secondary hover:bg-primary px-3 py-2 text-foreground";

export function Translation({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const { prefs, loading, error, refresh } = useHotkeySettings();
  const persistPrefs = usePersistPrefs("translation");

  if (!prefs) {
    return (
      <>
        {!hideHeader && <PageHeader title={t("translation.title")} />}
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

  const onWorkingLanguagesChange = (workingLanguages: string[]) => {
    void persistPrefs((current) => ({ ...current, workingLanguages }), t("translation.save.workingFailed"));
  };
  const toggleWorkingLanguage = (lang: string) => {
    const next =
      prefs.workingLanguages.includes(lang) ?
        prefs.workingLanguages.filter((l) => l !== lang)
      : [...prefs.workingLanguages, lang];
    onWorkingLanguagesChange(next);
  };
  const onTargetChange = (translationTargetLanguage: string) => {
    void persistPrefs((current) => ({ ...current, translationTargetLanguage }), t("translation.save.targetFailed"));
  };

  const triggerLabel = formatComboLabel(prefs.dictationHotkey);
  const translationHotkeyLabel = formatComboLabel(prefs.translationHotkey);

  const targetOptions = useMemo(
    () => [
      { value: "", label: t("translation.target.disabled", { shortcut: translationHotkeyLabel }) },
      ...SUPPORTED_LANGUAGES.map((lang) => ({ value: lang, label: lang })),
    ],
    [t, translationHotkeyLabel],
  );

  return (
    <>
      {!hideHeader && <PageHeader title={t("translation.title")} />}

      <div className="flex flex-col gap-4">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-sm bg-destructive/20 border border-destructive/40 p-3 text-sm text-destructive"
          >
            <span>
              {t("common.settingsLoadFailed")}：{error}
            </span>
            <button
              type="button"
              onClick={() => {
                void refresh();
              }}
              disabled={loading}
              className={`shrink-0 ${secondaryButtonBase} text-sm ${loading ? loadingClasses : ""}`}
            >
              {loading ? t("common.loading") : t("common.retry")}
            </button>
          </div>
        )}

        <div className="rounded-xl bg-surface p-4 !bg-background">
          <p className="text-sm text-foreground">{t("translation.working.title")}</p>
          <p className="mt-1 text-xs text-foreground-variant">{t("translation.working.desc")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUPPORTED_LANGUAGES.map((lang) => {
              const checked = prefs.workingLanguages.includes(lang);
              return (
                <button
                  key={lang}
                  onClick={() => toggleWorkingLanguage(lang)}
                  className={`rounded-sm px-3 py-2 text-xs transition-colors duration-200 ${checked ? "bg-secondary text-foreground" : "bg-surface-variant hover:bg-primary text-foreground-variant hover:text-foreground"}`}
                >
                  {lang}
                </button>
              );
            })}
          </div>
        </div>

        <Card className={cardClasses.plain}>
          <div className="grid grid-cols-2 gap-2 items-center">
            <div>
              <p className="text-sm text-foreground">{t("translation.target.title")}</p>
              <p className="mt-1 text-xs text-foreground-variant">
                {t("translation.target.desc", { shortcut: translationHotkeyLabel })}
              </p>
            </div>
            <div className="flex justify-end">
              <SelectLite
                value={prefs.translationTargetLanguage}
                onChange={onTargetChange}
                options={targetOptions}
                placeholder={t("translation.target.disabled", { shortcut: translationHotkeyLabel })}
                ariaLabel={t("translation.target.title")}
                triggerClassName="rounded-sm"
              />
            </div>
          </div>
        </Card>

        <Card className={cardClasses.note}>
          <ol className="text-xs space-y-2 text-foreground">
            <li>- {t("translation.howto.step1", { trigger: triggerLabel })}</li>
            <li>- {t("translation.howto.step2", { trigger: triggerLabel })}</li>
            <li>- {t("translation.howto.step3", { shortcut: translationHotkeyLabel })}</li>
            <li>- {t("translation.howto.step4", { trigger: triggerLabel })}</li>
            <li>- {t("translation.howto.step5")}</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
