import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "./Atoms";
import { SelectLite } from "../components/ui/SelectLite";
import { SUPPORTED_LANGUAGES } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { formatComboLabel } from "../lib/hotkey";
import type { UserPreferences } from "../lib/types";

export function Translation({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const { prefs, loading, error, refresh, updatePrefs: savePrefs } = useHotkeySettings();

  const persistPrefs = async (resolveNext: (current: UserPreferences) => UserPreferences, failureMessage: string) => {
    try {
      await savePrefs(resolveNext);
    } catch (error) {
      console.error("[translation] failed to save preferences", error);
      console.error("[translation]", failureMessage);
      await refresh().catch((refreshError) => {
        console.warn("[translation] failed to refresh preferences after save error", refreshError);
      });
    }
  };

  if (!prefs) {
    return (
      <>
        {!hideHeader && <PageHeader title={t("translation.title")} />}
        <Card>
          {error ?
            <div role="alert" className="flex flex-col gap-2">
              <div className="text-xs text-destructive">
                {t("common.settingsLoadFailed")}：{error}
              </div>
              <button
                type="button"
                onClick={() => {
                  void refresh();
                }}
                disabled={loading}
                className={`self-start rounded-lg bg-secondary px-3 py-2 text-xs text-foreground ${loading ? "cursor-not-allowed opacity-40" : ""}`}
              >
                {loading ? t("common.loading") : t("common.retry")}
              </button>
            </div>
          : <div className="text-xs text-foreground-variant">{t("common.loading")}</div>}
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
  const enabled = prefs.translationTargetLanguage.trim() !== "";

  const targetOptions = useMemo(
    () => [
      { value: "", label: t("translation.target.disabled") },
      ...SUPPORTED_LANGUAGES.map((lang) => ({ value: lang, label: lang })),
    ],
    [t],
  );

  return (
    <>
      {!hideHeader && <PageHeader title={t("translation.title")} />}

      <div className="flex flex-col gap-4">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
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
              className={`shrink-0 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive ${loading ? "cursor-not-allowed opacity-40" : ""}`}
            >
              {loading ? t("common.loading") : t("common.retry")}
            </button>
          </div>
        )}

        <Card className="!bg-background !border-0">
          <div className="mb-2 text-sm text-foreground">{t("translation.working.title")}</div>
          <div className="flex flex-wrap gap-2">
            {SUPPORTED_LANGUAGES.map((lang) => {
              const checked = prefs.workingLanguages.includes(lang);
              return (
                <button
                  key={lang}
                  onClick={() => toggleWorkingLanguage(lang)}
                  className={`rounded-sm px-3 py-2 text-xs transition-colors duration-200 ${checked ? "bg-secondary text-foreground" : "bg-surface-variant hover:bg-primary hover:text-foreground text-foreground-variant"}`}
                >
                  {lang}
                </button>
              );
            })}
          </div>
        </Card>

        <Card className="!bg-background !border-0">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-sm text-foreground">{t("translation.target.title")}</div>
            <span
              className={`rounded-full px-2 py-1 text-xs uppercase ${enabled ? "bg-primary/10 text-primary" : "bg-foreground-variant/10 text-foreground-variant"}`}
            >
              {enabled ? t("translation.statusEnabled") : t("translation.statusDisabled")}
            </span>
          </div>
          <SelectLite
            value={prefs.translationTargetLanguage}
            onChange={onTargetChange}
            options={targetOptions}
            placeholder={t("translation.target.disabled")}
            ariaLabel={t("translation.target.title")}
            triggerClassName="min-w-[280px] text-xs rounded-sm !bg-surface-variant"
          />
        </Card>

        <Card className="!bg-background !border-0">
          <div className="mb-2 text-sm text-foreground">{t("translation.howto.title")}</div>
          <ol className="text-xs space-y-2 text-foreground-variant">
            <li>- {t("translation.howto.step1", { trigger: triggerLabel })}</li>
            <li>- {t("translation.howto.step2", { trigger: triggerLabel })}</li>
            <li>- {t("translation.howto.step3", { shortcut: translationHotkeyLabel })}</li>
            <li>- {t("translation.howto.step4")}</li>
            <li>- {t("translation.howto.step5")}</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
