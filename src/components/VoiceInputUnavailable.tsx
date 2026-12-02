import { useTranslation } from "react-i18next";

export function VoiceInputUnavailableNotice({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  return <p className={`text-xs text-foreground-variant ${className}`}>{t("settings.voiceUnavailable")}</p>;
}

export function VoiceInputUnavailableWindow() {
  const { t } = useTranslation();
  return (
    <div className="flex h-screen w-full items-center justify-center bg-background px-4 text-xs text-foreground">
      {t("settings.voiceUnavailable")}
    </div>
  );
}
