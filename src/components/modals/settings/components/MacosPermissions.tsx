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

  useEffect(() => {
    refreshPermissions();
    refreshHotkey();
    refreshWindowsIme();
    refreshNetwork();
    const hotkeyId = window.setInterval(refreshHotkey, 1000);
    const permissionId = window.setInterval(refreshPermissions, 10000);
    const networkId = window.setInterval(refreshNetwork, 30000);
    const onFocus = () => {
      refreshPermissions();
      refreshHotkey();
      refreshWindowsIme();
      refreshNetwork();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(hotkeyId);
      window.clearInterval(permissionId);
      window.clearInterval(networkId);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const reRequestAccessibility = async () => {
    await requestAccessibilityPermission();
    refreshPermissions();
  };

  const reRequestMicrophone = async () => {
    if (microphone === "denied" || microphone === "restricted") {
      await openSystemSettings("microphone");
      refreshPermissions();
      return;
    }
    const status = await requestMicrophonePermission();
    setMicrophone(status);
    if (status === "denied" || status === "restricted") {
      await openSystemSettings("microphone");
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
              {accessibility !== "granted" && accessibility !== "notApplicable" && (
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
  if (status === "loading") {
    return (
      <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status === "granted") {
    return (
      <span className={`${STYLES.pillBase} bg-green-600/10 text-green-600`}>
        <Icon name="check" size={12} />
        {t("settings.permissions.granted")}
      </span>
    );
  }
  if (status === "notApplicable") {
    return (
      <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
        {t("settings.permissions.notApplicable")}
      </span>
    );
  }
  if (status === "denied" || status === "restricted") {
    return (
      <span className={`${STYLES.pillBase} bg-destructive/10 text-destructive`}>
        {t("settings.permissions.denied")}
      </span>
    );
  }
  return (
    <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
      {t("settings.permissions.indeterminate")}
    </span>
  );
}

function HotkeyStatusPill({ status }: { status: HotkeyStatus | null }) {
  const { t } = useTranslation();
  if (!status) {
    return (
      <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status.state === "installed") {
    return (
      <span className={`${STYLES.pillBase} bg-green-600/10 text-green-600`}>
        <Icon name="check" size={12} />
        {t("settings.permissions.hotkeyInstalled")}
      </span>
    );
  }
  if (status.state === "starting") {
    return (
      <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
        {t("settings.permissions.hotkeyStarting")}
      </span>
    );
  }
  return (
    <span className={`${STYLES.pillBase} bg-destructive/10 text-destructive`}>
      {t("settings.permissions.hotkeyFailed")}
    </span>
  );
}

function WindowsImeStatusPill({ status }: { status: WindowsImeStatus | null }) {
  const { t } = useTranslation();
  if (!status) {
    return (
      <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status.state === "installed") {
    return (
      <span className={`${STYLES.pillBase} bg-green-600/10 text-green-600`}>
        <Icon name="check" size={12} />
        {t("settings.permissions.windowsImeInstalled")}
      </span>
    );
  }
  return (
    <span className={`${STYLES.pillBase} bg-destructive/10 text-destructive`}>
      {t("settings.permissions.windowsImeUnavailable")}
    </span>
  );
}

function NetworkStatusPill({ status }: { status: NetworkCheckResult | null }) {
  const { t } = useTranslation();
  if (!status) {
    return (
      <span className={`${STYLES.pillBase} bg-surface-variant text-foreground-variant`}>
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status.online) {
    return (
      <span className={`${STYLES.pillBase} bg-green-600/10 text-green-600`}>
        <Icon name="check" size={12} />
        {t("settings.permissions.networkOk")}
      </span>
    );
  }
  return (
    <span className={`${STYLES.pillBase} bg-destructive/10 text-destructive`}>
      {t("settings.permissions.networkOffline")}
    </span>
  );
}
