// 语音输出语言偏好面板：控制语音转写/AI 辅助功能的输出语言。
// "跟随系统"模式下，输出语言跟随应用界面语言设置。

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import i18n, { outputPrefsForLocale, type SupportedLocale } from "../../../../i18n";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SegmentedControl } from "../";

type OutputLanguagePreference = "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";

function resolvedLocaleFromI18n(): SupportedLocale {
  const lang = (i18n.resolvedLanguage || i18n.language || "").toLowerCase();
  return (
    lang.startsWith("zh-tw") || lang.includes("hant") ? "zh-TW"
    : lang.startsWith("zh-cn") || lang.startsWith("zh") ? "zh-CN"
    : lang.startsWith("ja") ? "ja"
    : lang.startsWith("ko") ? "ko"
    : "en"
  );
}

export function OutputLanguageSection() {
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
    <SegmentedControl
      label={t("settings.outputLanguage.title")}
      options={options}
      value={currentValue}
      onChange={handleChange}
    />
  );
}
