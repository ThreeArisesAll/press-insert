// 语音输出语言偏好面板：控制语音转写/AI 辅助功能的输出语言。
// 与应用界面语言（由 SettingsCenterModal 内联控制）独立。

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SegmentedControl } from "../";

type OutputLanguagePreference = "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";

export function OutputLanguageSection() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();

  const currentValue: OutputLanguagePreference = prefs?.outputLanguagePreference ?? "auto";

  const options = useMemo(() => {
    const followSystem = { value: "auto" as OutputLanguagePreference, label: t("settings.language.followSystem") };
    const localeOptions = [
      { value: "zhCn" as OutputLanguagePreference, label: t("settings.language.zh") },
      { value: "zhTw" as OutputLanguagePreference, label: t("settings.language.zhTW") },
      { value: "en" as OutputLanguagePreference, label: t("settings.language.en") },
      { value: "ja" as OutputLanguagePreference, label: t("settings.language.ja") },
      { value: "ko" as OutputLanguagePreference, label: t("settings.language.ko") },
    ].sort((a, b) => a.label.localeCompare(b.label, "en"));
    return [followSystem, ...localeOptions];
  }, [t]);

  const handleChange = async (next: OutputLanguagePreference) => {
    const chineseScriptPreference: "simplified" | "traditional" | "auto" =
      next === "zhCn" ? "simplified"
      : next === "zhTw" ? "traditional"
      : "auto";
    await updatePrefs((current) => ({ ...current, outputLanguagePreference: next, chineseScriptPreference }));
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
