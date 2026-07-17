import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../Icon";
import {
  checkAccessibilityPermission,
  checkMicrophonePermission,
  checkNetwork,
  getHotkeyStatus,
  getWindowsImeStatus,
  openSystemSettings,
  requestAccessibilityPermission,
  requestMicrophonePermission,
} from "../../../../lib/ipc";
import type { NetworkCheckResult } from "../../../../lib/ipc";
import type { HotkeyStatus, PermissionStatus, WindowsImeStatus } from "../../../../lib/types";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SettingRow, SectionTitle } from "./shared";
import { STYLES } from "../constants";

type Tone = "success" | "neutral" | "destructive";

const TONE_CLASS: Record<Tone, string> = {
  success: "bg-green-600/20 text-green-600",
  neutral: "bg-surface-variant text-foreground-variant",
  destructive: "bg-destructive/20 text-destructive",
};

function StatusPill({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={`${STYLES.pillBase} ${TONE_CLASS[tone]}`}>
      {tone === "success" && <Icon name="check" size={12} />}
      {label}
    </span>
  );
}

export function MacosPermissions() {
  const { t } = useTranslation();
  const [accessibility, setAccessibility] = useState<PermissionStatus | "loading">("loading");
  const [microphone, setMicrophone] = useState<PermissionStatus | "loading">("loading");
  const [hotkey, setHotkey] = useState<HotkeyStatus | null>(null);
  const [windowsIme, setWindowsIme] = useState<WindowsImeStatus | null>(null);
  const [network, setNetwork] = useState<NetworkCheckResult | null>(null);
  const { capability } = useHotkeySettings();

  const refreshPermissions = async () => {
    const [a, m] = await Promise.all([checkAccessibilityPermission(), checkMicrophonePermission()]);
    setAccessibility(a);
    setMicrophone(m);
  };

  const refreshHotkey = async () => {
    setHotkey(await getHotkeyStatus());
  };

  const refreshWindowsIme = async () => {
    setWindowsIme(await getWindowsImeStatus());
  };

  const refreshNetwork = async () => {
    try {
      setNetwork(await checkNetwork());
    } catch {
      setNetwork({ online: false, latencyMs: null });
    }
  };

  const refreshAll = () => {
    refreshPermissions();
    refreshHotkey();
    refreshWindowsIme();
    refreshNetwork();
  };

  useEffect(() => {
    refreshAll();
    const hotkeyId = window.setInterval(refreshHotkey, 1000);
    const permissionId = window.setInterval(refreshPermissions, 10000);
    const networkId = window.setInterval(refreshNetwork, 30000);
    window.addEventListener("focus", refreshAll);
    return () => {
      window.clearInterval(hotkeyId);
      window.clearInterval(permissionId);
      window.clearInterval(networkId);
      window.removeEventListener("focus", refreshAll);
    };
  }, []);

  const reRequestAccessibility = async () => {
    await requestAccessibilityPermission();
    refreshPermissions();
  };

  const reRequestMicrophone = async () => {
    if (microphone === "denied" || microphone === "restricted") {
      await openSystemSettings("microphone");
    } else {
      const status = await requestMicrophonePermission();
      setMicrophone(status);
      if (status === "denied" || status === "restricted") {
        await openSystemSettings("microphone");
      }
    }
    refreshPermissions();
  };

  return (
    <div className={`${STYLES.aiCard} gap-2 space-y-4`}>
      <SectionTitle>{t("settings.permissions.title")}</SectionTitle>
      <div className={`${STYLES.aiCardInner} gap-2 space-y-2`}>
        <SettingRow label={t("settings.permissions.micLabel")}>
          <div className="flex gap-2 items-center justify-end w-full">
            {microphone !== "granted" && microphone !== "notApplicable" && microphone !== "loading" && (
              <button className={STYLES.smallActionButton} onClick={reRequestMicrophone}>
                {microphone === "denied" || microphone === "restricted" ?
                  t("settings.permissions.openSystem")
                : t("settings.permissions.grant")}
              </button>
            )}
            <PermissionPill status={microphone} />
          </div>
        </SettingRow>

        {capability?.requiresAccessibilityPermission && (
          <SettingRow label={t("settings.permissions.accLabel")}>
            <div className="flex gap-2 items-center justify-end w-full">
              {accessibility !== "granted" && accessibility !== "notApplicable" && accessibility !== "loading" && (
                <button className={STYLES.smallActionButton} onClick={reRequestAccessibility}>
                  {t("settings.permissions.grant")}
                </button>
              )}
              <PermissionPill status={accessibility} />
            </div>
          </SettingRow>
        )}

        <SettingRow label={t("settings.permissions.hotkeyLabel")}>
          <div className="flex gap-2 items-center justify-end w-full">
            <HotkeyStatusPill status={hotkey} />
          </div>
        </SettingRow>

        {windowsIme?.state !== "notWindows" && (
          <SettingRow
            label={t("settings.permissions.windowsImeLabel")}
            description={windowsIme && t(`settings.permissions.windowsIme.${windowsIme.state}`)}
          >
            <div className="flex gap-2 items-center justify-end w-full">
              <WindowsImeStatusPill status={windowsIme} />
            </div>
          </SettingRow>
        )}

        <SettingRow label={t("settings.permissions.networkLabel")}>
          <div className="flex gap-2 items-center justify-end w-full">
            {network && !network.online && (
              <button className={STYLES.smallActionButton} onClick={refreshNetwork}>
                {t("common.retry")}
              </button>
            )}
            <NetworkStatusPill status={network} />
          </div>
        </SettingRow>
      </div>
    </div>
  );
}

function PermissionPill({ status }: { status: PermissionStatus | "loading" }) {
  const { t } = useTranslation();
  switch (status) {
    case "granted":
      return <StatusPill tone="success" label={t("settings.permissions.granted")} />;
    case "denied":
    case "restricted":
      return <StatusPill tone="destructive" label={t("settings.permissions.denied")} />;
    case "notApplicable":
      return <StatusPill tone="neutral" label={t("settings.permissions.notApplicable")} />;
    case "loading":
      return <StatusPill tone="neutral" label={t("settings.permissions.checking")} />;
    default:
      return <StatusPill tone="neutral" label={t("settings.permissions.indeterminate")} />;
  }
}

function HotkeyStatusPill({ status }: { status: HotkeyStatus | null }) {
  const { t } = useTranslation();
  if (!status) return <StatusPill tone="neutral" label={t("settings.permissions.checking")} />;
  if (status.state === "installed")
    return <StatusPill tone="success" label={t("settings.permissions.hotkeyInstalled")} />;
  if (status.state === "starting")
    return <StatusPill tone="neutral" label={t("settings.permissions.hotkeyStarting")} />;
  return <StatusPill tone="destructive" label={t("settings.permissions.hotkeyFailed")} />;
}

function WindowsImeStatusPill({ status }: { status: WindowsImeStatus | null }) {
  const { t } = useTranslation();
  if (!status) return <StatusPill tone="neutral" label={t("settings.permissions.checking")} />;
  if (status.state === "installed")
    return <StatusPill tone="success" label={t("settings.permissions.windowsImeInstalled")} />;
  return <StatusPill tone="destructive" label={t("settings.permissions.windowsImeUnavailable")} />;
}

function NetworkStatusPill({ status }: { status: NetworkCheckResult | null }) {
  const { t } = useTranslation();
  if (!status) return <StatusPill tone="neutral" label={t("settings.permissions.checking")} />;
  if (status.online) return <StatusPill tone="success" label={t("settings.permissions.networkOk")} />;
  return <StatusPill tone="destructive" label={t("settings.permissions.networkOffline")} />;
}
