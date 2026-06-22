import { useTranslation } from "react-i18next";
import { Toggle } from "../../../ui/Toggle";

export function LlmThinking({ enabled, onToggle }: { enabled: boolean; onToggle: (next: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <div title={t("settings.providers.thinkingModeHint")} className="flex items-center gap-1 whitespace-nowrap">
      <span className="text-xs text-foreground">{t("settings.providers.thinkingModeLabel")}</span>
      <Toggle on={enabled} onToggle={onToggle} />
    </div>
  );
}
