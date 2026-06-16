import { useTranslation } from "react-i18next";
import { Toggle } from "./shared";

export function LlmThinkingToggle({ enabled, onToggle }: { enabled: boolean; onToggle: (next: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <div
      title={t("settings.providers.thinkingModeHint")}
      className="flex items-center gap-1.5 pl-0.5 whitespace-nowrap"
    >
      <span className="text-xs text-foreground-variant">{t("settings.providers.thinkingModeLabel")}</span>
      <Toggle on={enabled} onToggle={onToggle} />
      <span className={`text-xs ${enabled ? "text-secondary" : "text-foreground-variant"}`}>
        {enabled ? t("settings.providers.thinkingModeOn") : t("settings.providers.thinkingModeOff")}
      </span>
    </div>
  );
}
