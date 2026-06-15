// Onboarding.tsx — first-run permission guide.
//
// Trigger: App.tsx startup check for accessibility + microphone; renders this component (instead of
// main Shell) if either is not authorized. Same semantics as the original Swift Onboarding,
// but simplified to a single-page three-step flow.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  checkAccessibilityPermission,
  checkMicrophonePermission,
  openSystemSettings,
  requestAccessibilityPermission,
  requestMicrophonePermission,
} from "../lib/ipc";
import { getHotkeyTriggerLabel } from "../lib/hotkey";
import type { PermissionStatus } from "../lib/types";
import { useHotkeySettings } from "../state/HotkeySettingsContext";

interface OnboardingProps {
  onComplete: () => void;
}

export function Onboarding({ onComplete }: OnboardingProps) {
  const { t } = useTranslation();
  const [accessibility, setAccessibility] = useState<PermissionStatus>("notDetermined");
  const [microphone, setMicrophone] = useState<PermissionStatus>("notDetermined");
  const [busy, setBusy] = useState(false);
  const refreshTimeoutRef = useRef<number | null>(null);
  const { capability } = useHotkeySettings();

  const refresh = async () => {
    const [a, m] = await Promise.all([checkAccessibilityPermission(), checkMicrophonePermission()]);
    setAccessibility(a);
    setMicrophone(m);
    if ((a === "granted" || a === "notApplicable") && (m === "granted" || m === "notApplicable")) {
      onComplete();
    }
  };

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, 1000);
    // Refresh immediately when user switches back from system settings
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      if (refreshTimeoutRef.current) clearTimeout(refreshTimeoutRef.current);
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

  const onRequestMicrophone = async () => {
    setBusy(true);
    try {
      if (microphone === "denied") {
        await openSystemSettings("microphone");
      } else {
        const status = await requestMicrophonePermission();
        setMicrophone(status);
        if (status === "denied" || status === "restricted") {
          await openSystemSettings("microphone");
        }
      }
    } finally {
      setBusy(false);
    }
    if (refreshTimeoutRef.current) clearTimeout(refreshTimeoutRef.current);
    refreshTimeoutRef.current = window.setTimeout(refresh, 800);
  };

  return (
    <div className="flex-1 flex items-center justify-center p-10">
      <div className="w-[520px] p-8 bg-surface rounded-[14px] border border-border/50">
        <div className="flex items-center gap-3.5 mb-[18px]">
          <div className="w-[52px] h-[52px] rounded-[13px] bg-gradient-to-br from-foreground to-primary text-primary-foreground text-[22px] font-bold flex items-center justify-center">
            OL
          </div>
          <div>
            <div className="text-lg font-semibold">{t("onboarding.welcome")}</div>
            <div className="text-[12.5px] text-foreground-variant mt-0.5">{t("onboarding.intro")}</div>
          </div>
        </div>

        <PermissionStep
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
          desc={t("onboarding.micDesc")}
          status={microphone}
          actionLabel={
            microphone === "granted" ? t("onboarding.actionGranted")
            : microphone === "denied" ?
              t("onboarding.actionOpenSystem")
            : t("onboarding.actionRequestMic")
          }
          onAction={onRequestMicrophone}
          disabled={busy || microphone === "granted"}
        />

        <div className="mt-[18px] px-3.5 py-3 rounded-lg bg-surface-variant text-[11.5px] text-foreground-variant leading-relaxed">
          {t("onboarding.footerHint")}
        </div>
      </div>
    </div>
  );
}

interface StepProps {
  index: number;
  title: string;
  desc: string;
  status: PermissionStatus;
  actionLabel: string;
  onAction: () => void;
  disabled: boolean;
  hint?: string;
}

function PermissionStep({ index, title, desc, status, actionLabel, onAction, disabled, hint }: StepProps) {
  const granted = status === "granted" || status === "notApplicable";
  return (
    <div className="py-3.5 border-t border-border/20 flex gap-3.5 items-start">
      <div
        className={`w-[22px] h-[22px] rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold ${
          granted ? "bg-primary text-primary-foreground" : "bg-foreground/[0.06] text-foreground-variant"
        }`}
      >
        {granted ? "✓" : index}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[13.5px] font-semibold">{title}</div>
        <div className="text-xs text-foreground-variant mt-[3px] leading-relaxed">{desc}</div>
        {hint && (
          <div className="text-[11px] text-foreground-variant mt-1 leading-relaxed">
            {hint.split("**").map((seg, i) =>
              i % 2 === 0 ?
                seg
              : <b key={i} className="text-foreground">
                  {seg}
                </b>,
            )}
          </div>
        )}
      </div>
      <button
        onClick={disabled ? undefined : onAction}
        disabled={disabled}
        className={`shrink-0 px-3.5 py-[7px] text-[12.5px] font-medium rounded-lg border-0 transition-colors duration-150 ease-out ${
          granted ? "bg-surface-variant text-foreground-variant" : "bg-foreground text-background"
        } ${disabled && !granted ? "opacity-60" : ""} ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
      >
        {actionLabel}
      </button>
    </div>
  );
}
