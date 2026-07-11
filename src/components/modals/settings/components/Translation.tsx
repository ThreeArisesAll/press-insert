import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card, PrefsLoadingCard } from "./shared";
import { Select } from "../../../../components/ui/Select";
import { SUPPORTED_LANGUAGES } from "../../../../lib/types";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { formatComboLabel } from "../../../../lib/hotkey";

export function Translation() {
  const { t } = useTranslation();
  const { prefs, loading, error, refresh, updatePrefs: savePrefs } = useHotkeySettings();

  if (!prefs) {
    return <PrefsLoadingCard error={error} loading={loading} onRetry={() => void refresh()} t={t} />;
  }

  const onTargetChange = (translationTargetLanguage: string) => {
    void savePrefs((current) => ({ ...current, translationTargetLanguage }));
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
    <div className="flex flex-col gap-4">
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-sm bg-destructive/20 border border-destructive/40 p-3 text-sm text-destructive"
        >
          <span>
            {t("common.settingsLoadFailed")}:{error}
          </span>
          <button
            type="button"
            onClick={() => {
              void refresh();
            }}
            disabled={loading}
            className={`shrink-0 uppercase rounded-sm bg-secondary hover:bg-primary px-3 py-2 text-foreground text-sm ${loading ? "cursor-not-allowed opacity-40" : ""}`}
          >
            {loading ? t("common.loading") : t("common.retry")}
          </button>
        </div>
      )}

      <Card className="!bg-background !border-0">
        <div className="grid grid-cols-2 gap-2 items-center">
          <div>
            <p className="text-sm text-foreground">{t("translation.target.title")}</p>
            <p className="mt-1 text-xs text-foreground-variant">
              {t("translation.target.desc", { shortcut: translationHotkeyLabel })}
            </p>
          </div>
          <div className="flex justify-end">
            <Select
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

      <Card className="!bg-surface-variant !border-0">
        <ol className="text-xs space-y-2 text-foreground">
          <li>- {t("translation.howto.step1", { trigger: triggerLabel })}</li>
          <li>- {t("translation.howto.step2", { trigger: triggerLabel })}</li>
          <li>- {t("translation.howto.step3", { shortcut: translationHotkeyLabel })}</li>
          <li>- {t("translation.howto.step4", { trigger: triggerLabel })}</li>
          <li>- {t("translation.howto.step5")}</li>
        </ol>
      </Card>
    </div>
  );
}
