// Translation.tsx — standalone "Translation" page, split out from Settings → Recording.
// Here users can:
//   - Check their working languages (multi-select, used as LLM polish/translate prompt context)
//   - Select a translation target language (single-select; selecting "disabled" means Shift doesn't trigger translation)
//   - View complete usage instructions (how to trigger, button location, capsule display)

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "./Atoms";
import { SavedToast } from "../components/SavedToast";
import { SelectLite } from "../components/ui/SelectLite";
import { SUPPORTED_LANGUAGES } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
import { formatComboLabel } from "../lib/hotkey";
import type { UserPreferences } from "../lib/types";

type SaveState = "idle" | "saving" | "saved" | "failed";

export function Translation({ hideHeader }: { hideHeader?: boolean }) {
  const { t } = useTranslation();
  const { prefs, loading, error, refresh, updatePrefs: savePrefs } = useHotkeySettings();
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const statusTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    },
    [],
  );

  const showSaveStatus = (state: SaveState, message: string, temporary = false) => {
    if (statusTimer.current !== null) {
      window.clearTimeout(statusTimer.current);
      statusTimer.current = null;
    }
    setSaveState(state);
    setSaveMessage(message);
    if (temporary) {
      statusTimer.current = window.setTimeout(() => {
        setSaveState("idle");
        setSaveMessage("");
        statusTimer.current = null;
      }, 1600);
    }
  };

  const persistPrefs = async (resolveNext: (current: UserPreferences) => UserPreferences, failureMessage: string) => {
    showSaveStatus("saving", t("common.saving"));
    try {
      await savePrefs(resolveNext);
      showSaveStatus("saved", t("common.saved"), true);
    } catch (error) {
      console.error("[translation] failed to save preferences", error);
      showSaveStatus("failed", failureMessage);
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
            <div role="alert" className="flex flex-col gap-2.5">
              <div className="text-xs text-destructive leading-normal">
                {t("common.settingsLoadFailed")}：{error}
              </div>
              <button
                type="button"
                onClick={() => {
                  void refresh();
                }}
                disabled={loading}
                className={`self-start rounded-full border-0 bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground ${loading ? "cursor-not-allowed opacity-64" : "cursor-default"}`}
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

      <div className="flex flex-col gap-3">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2.5 rounded-[10px] border border-destructive/22 bg-destructive/7 px-3 py-2 text-[11.5px] leading-normal text-destructive"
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
              className={`shrink-0 rounded-full border-0 bg-destructive/12 px-2.5 py-1 text-[11px] font-semibold text-destructive ${loading ? "cursor-not-allowed opacity-64" : "cursor-default"}`}
            >
              {loading ? t("common.loading") : t("common.retry")}
            </button>
          </div>
        )}

        <SavedToast saveState={saveState} message={saveMessage} />

        <Card>
          <div className="mb-3 text-[13px] font-semibold">{t("translation.working.title")}</div>
          <div className="flex flex-wrap gap-1.5">
            {SUPPORTED_LANGUAGES.map((lang) => {
              const checked = prefs.workingLanguages.includes(lang);
              return (
                <button
                  key={lang}
                  onClick={() => toggleWorkingLanguage(lang)}
                  className={`rounded-full border-0 px-3 py-1.5 font-inherit text-[12.5px] transition-[background,color] duration-100 ease-out ${checked ? "bg-primary font-semibold text-primary-foreground" : "bg-foreground/5 font-medium text-foreground"} cursor-default`}
                >
                  {lang}
                </button>
              );
            })}
          </div>
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between">
            <div className="text-[13px] font-semibold">{t("translation.target.title")}</div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${enabled ? "bg-primary/10 text-primary" : "bg-foreground/5 text-foreground-variant"}`}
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
            triggerClassName="w-full max-w-[360px] text-[13px] !bg-background"
          />
        </Card>

        <Card>
          <div className="mb-2.5 text-[13px] font-semibold">{t("translation.howto.title")}</div>
          <ol className="m-0 pl-[18px] text-[12.5px] leading-[1.7] text-foreground">
            <li>{t("translation.howto.step1", { trigger: triggerLabel })}</li>
            <li>{t("translation.howto.step2", { trigger: triggerLabel })}</li>
            <li>{t("translation.howto.step3", { shortcut: translationHotkeyLabel })}</li>
            <li>{t("translation.howto.step4")}</li>
            <li>{t("translation.howto.step5")}</li>
          </ol>
        </Card>
      </div>
    </>
  );
}
