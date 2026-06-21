import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { outputPrefsForLocale, resolvedLocaleFromI18n } from "../../../../i18n";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SegmentedControl } from "../../../ui/SegmentedControl";

type OutputLanguagePreference = "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";

export function OutputLanguage() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();

  const followSystem = prefs?.outputLanguageFollowSystem ?? true;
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
      const resolved = outputPrefsForLocale(resolvedLocaleFromI18n());
      await updatePrefs((current) => ({
        ...current,
        outputLanguageFollowSystem: true,
        outputLanguagePreference: resolved.outputLanguagePreference,
        chineseScriptPreference: resolved.chineseScriptPreference,
      }));
    } else {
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
    <SegmentedControl
      className="!bg-background"
      label={t("settings.outputLanguage.title")}
      description={t("settings.outputLanguage.desc")}
      options={options}
      value={currentValue}
      onChange={handleChange}
    />
  );
}
