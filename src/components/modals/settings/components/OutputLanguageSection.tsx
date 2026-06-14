// 语音输出语言偏好面板：控制语音转写/AI 辅助功能的输出语言。
// 与应用界面语言（由 SettingsCenterModal 内联控制）独立。

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SelectLite } from "../../../../components/ui/SelectLite";
import { Card } from "../../../../pages/Atoms";
import { SettingRow } from "./shared";

type OutputLanguagePreference = "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";

export function OutputLanguageSection() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();

  const currentValue: OutputLanguagePreference = prefs?.outputLanguagePreference ?? "auto";

  const options = useMemo(
    () => [
      { value: "auto", label: t("settings.language.followSystem") },
      { value: "zhCn", label: t("settings.language.zh") },
      { value: "zhTw", label: t("settings.language.zhTW") },
      { value: "en", label: t("settings.language.en") },
      { value: "ja", label: t("settings.language.ja") },
      { value: "ko", label: t("settings.language.ko") },
    ],
    [t],
  );

  const handleChange = async (next: string) => {
    const nextPref = next as OutputLanguagePreference;
    const chineseScriptPreference: "simplified" | "traditional" | "auto" =
      nextPref === "zhCn" ? "simplified"
      : nextPref === "zhTw" ? "traditional"
      : "auto";
    await updatePrefs((current) => ({ ...current, outputLanguagePreference: nextPref, chineseScriptPreference }));
  };

  return (
    <Card>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{t("settings.outputLanguage.title")}</div>
      <SettingRow label={t("settings.outputLanguage.label")}>
        <SelectLite
          value={currentValue}
          onChange={handleChange}
          options={options}
          ariaLabel={t("settings.outputLanguage.label")}
          style={{ maxWidth: 220, minWidth: 200 }}
        />
      </SettingRow>
    </Card>
  );
}
