// Voice output language preference panel: controls output language for speech transcription/AI assist features.
// In "follow system" mode, output language follows the application interface language setting.

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { outputPrefsForLocale, resolvedLocaleFromI18n } from "../../../../i18n";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SegmentedControl } from "../../../ui/SegmentedControl";
import { STYLES } from "../constants";
import { SectionTitle } from "./shared";

type OutputLanguagePreference = "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";

export function OutputLanguage() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();

  const followSystem = prefs?.outputLanguageFollowSystem ?? true;
  // When followSystem is true, display "auto" as selected; otherwise show the concrete value.
  const currentValue: OutputLanguagePreference = followSystem ? "auto" : (prefs?.outputLanguagePreference ?? "auto");

  const options = useMemo(() => {
    const followSystemOption = {
      value: "auto" as OutputLanguagePreference,
      label: t("settings.language.followSystem"),
    };
    const localeOptions = [
      { value: "zhCn" as OutputLanguagePreference, label: t("settings.language.zh") },
      { value: "zhTw" as OutputLanguagePreference, label: t("settings.language.zhTW") },
      { value: "en" as OutputLanguagePreference, label: t("settings.language.en") },
      { value: "ja" as OutputLanguagePreference, label: t("settings.language.ja") },
      { value: "ko" as OutputLanguagePreference, label: t("settings.language.ko") },
    ].sort((a, b) => a.label.localeCompare(b.label, "en"));
    return [followSystemOption, ...localeOptions];
  }, [t]);

  const handleChange = async (next: OutputLanguagePreference) => {
    if (next === "auto") {
      // User chose "follow system": resolve output language from current interface language.
      const resolved = outputPrefsForLocale(resolvedLocaleFromI18n());
      await updatePrefs((current) => ({
        ...current,
        outputLanguageFollowSystem: true,
        outputLanguagePreference: resolved.outputLanguagePreference,
        chineseScriptPreference: resolved.chineseScriptPreference,
      }));
    } else {
      // User chose a specific language: stop following system.
      const chineseScriptPreference: "simplified" | "traditional" | "auto" =
        next === "zhCn" ? "simplified"
        : next === "zhTw" ? "traditional"
        : "auto";
      await updatePrefs((current) => ({
        ...current,
        outputLanguageFollowSystem: false,
        outputLanguagePreference: next,
        chineseScriptPreference,
      }));
    }
  };

  return (
    <div className={STYLES.aiCard}>
      <SectionTitle>{t("settings.outputLanguage.title")}</SectionTitle>
      <SegmentedControl
        label={t("settings.outputLanguage.label")}
        options={options}
        value={currentValue}
        onChange={handleChange}
      />
    </div>
  );
}
