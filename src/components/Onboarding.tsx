import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { checkAccessibilityPermission, openSystemSettings, requestAccessibilityPermission } from "../api";
import { getHotkeyTriggerLabel } from "../lib/hotkey";
import type { PermissionStatus } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";

interface OnboardingProps {
  onComplete: () => void;
}

export function Onboarding({ onComplete }: OnboardingProps) {
  const { t } = useTranslation();
  const [accessibility, setAccessibility] = useState<PermissionStatus>("notDetermined");
  const [busy, setBusy] = useState(false);
  const { capability } = useHotkeySettings();

  const refresh = async () => {
    const accessibilityStatus = await checkAccessibilityPermission();
    setAccessibility(accessibilityStatus);
    if (accessibilityStatus === "granted" || accessibilityStatus === "notApplicable") {
      onComplete();
    }
  };

  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const onGrantAccessibility = async () => {
    setBusy(true);
    try {
      await requestAccessibilityPermission();
      await openSystemSettings("accessibility");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center w-full">
      <div className="w-[560px] space-y-4">
        <div className="flex items-center p-4 bg-border/20 rounded-xl">
          <div>
            <div className="text-lg text-foreground font-semibold">{t("onboarding.welcome")}</div>
            <div className="text-xs text-foreground-variant mt-1">{t("onboarding.intro")}</div>
          </div>
        </div>

        <div className="bg-surface rounded-xl overflow-hidden">
          <PermissionStep
            className="border-b border-border/20"
            index={1}
            title={
              capability?.requiresAccessibilityPermission ?
                t("onboarding.accessibilityTitle")
              : t("onboarding.hotkeyTitle")
            }
            desc={
              capability?.requiresAccessibilityPermission ?
                t("onboarding.accessibilityDesc", { trigger: getHotkeyTriggerLabel(capability.availableTriggers[0]) })
              : (capability?.statusHint ?? t("onboarding.hotkeyDesc"))
            }
            status={accessibility}
            actionLabel={
              !capability?.requiresAccessibilityPermission || accessibility === "notApplicable" ?
                t("onboarding.actionNotApplicable")
              : accessibility === "granted" ?
                t("onboarding.actionGranted")
              : accessibility === "denied" ?
                t("onboarding.actionOpenSystem")
              : t("onboarding.actionGrant")
            }
            onAction={onGrantAccessibility}
            disabled={
              busy ||
              !capability?.requiresAccessibilityPermission ||
              accessibility === "granted" ||
              accessibility === "notApplicable"
            }
            hint={capability?.requiresAccessibilityPermission ? t("onboarding.accessibilityHint") : undefined}
          />

          <PermissionStep
            index={2}
            title={t("onboarding.micTitle")}
            desc={t("settings.voiceUnavailable")}
            status="notDetermined"
            actionLabel={t("settings.voiceUnavailable")}
            onAction={() => {}}
            disabled
          />
        </div>

        <div className="mt-4 p-4 rounded-xl bg-border/20 text-xs text-foreground-variant">
          {t("onboarding.footerHint")}
        </div>
      </div>
    </div>
  );
}

interface StepProps {
  className?: string;
  index: number;
  title: string;
  desc: string;
  status: PermissionStatus;
  actionLabel: string;
  onAction: () => void;
  disabled: boolean;
  hint?: string;
}

function PermissionStep({ className, index, title, desc, status, actionLabel, onAction, disabled, hint }: StepProps) {
  const granted = status === "granted" || status === "notApplicable";
  return (
    <div
      className={[
        "flex gap-4 p-4 hover:bg-border/20 items-start overflow-hidden transition-colors duration-200",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="w-[24px] h-[24px] rounded-full shrink-0 flex items-center justify-center text-xs font-semibold bg-primary text-foreground">
        {granted ? "✓" : index}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-foreground font-semibold">{title}</div>
        <div className="text-xs text-foreground-variant mt-1">{desc}</div>
        {hint && (
          <div className="text-xs text-foreground-variant mt-1">
            {hint.split("**").map((seg, i) =>
              i % 2 === 0 ?
                seg
              : <b key={i} className="font-semibold">
                  {seg}
                </b>,
            )}
          </div>
        )}
      </div>
      <button
        onClick={disabled ? undefined : onAction}
        disabled={disabled}
        className={`shrink-0 px-3 py-2 text-xs rounded-sm uppercase border-0 transition-colors duration-200 ${
          granted ? "bg-foreground text-background" : "bg-secondary text-foreground"
        } ${disabled && !granted ? "opacity-40" : "opacity-100"} ${disabled ? "cursor-not-allowed" : "hover:bg-primary cursor-pointer"}`}
      >
        {actionLabel}
      </button>
    </div>
  );
}
