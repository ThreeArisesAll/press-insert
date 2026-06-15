// Permissions / Connectivity panel: microphone / accessibility / global hotkey / Windows IME / network.
// Contains three status Pills + adapter name translation helper function.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../../components/Icon";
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
import { SettingRow } from "./shared";
import { STYLES } from "../";

export function PermissionsSection() {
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
    // Microphone check briefly opens the input stream; avoid polling every second to prevent
    // privacy indicator from flickering frequently.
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
    <div className={STYLES.aiCard}>
      <div className="text-[13px] font-semibold mb-1.5">{t("settings.permissions.title")}</div>
      <SettingRow label={t("settings.permissions.micLabel")}>
        <div className="flex gap-2 items-center justify-end w-full">
          <PermissionPill status={microphone} />
          {microphone !== "granted" && microphone !== "notApplicable" && microphone !== "loading" && (
            <button
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground-variant bg-transparent hover:bg-surface-variant transition-colors cursor-pointer"
              onClick={reRequestMicrophone}
            >
              {microphone === "denied" || microphone === "restricted" ?
                t("settings.permissions.openSystem")
              : t("settings.permissions.grant")}
            </button>
          )}
        </div>
      </SettingRow>
      {capability?.requiresAccessibilityPermission && (
        <SettingRow label={t("settings.permissions.accLabel")}>
          <div className="flex gap-2 items-center justify-end w-full">
            <PermissionPill status={accessibility} />
            {accessibility !== "granted" && accessibility !== "notApplicable" && (
              <button
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground-variant bg-transparent hover:bg-surface-variant transition-colors cursor-pointer"
                onClick={reRequestAccessibility}
              >
                {t("settings.permissions.grant")}
              </button>
            )}
          </div>
        </SettingRow>
      )}
      <SettingRow label={t("settings.permissions.hotkeyLabel")}>
        <div className="flex gap-2 items-center min-w-0 justify-end w-full">
          {hotkey?.message && (
            <span className="text-[11.5px] text-foreground-variant whitespace-nowrap overflow-hidden text-ellipsis min-w-0 flex-[0_1_auto]">
              {hotkey.message}
            </span>
          )}
          <HotkeyStatusPill status={hotkey} />
        </div>
      </SettingRow>
      {windowsIme?.state !== "notWindows" && (
        <SettingRow label={t("settings.permissions.windowsImeLabel")}>
          <div className="flex gap-2 items-center min-w-0 justify-end w-full">
            {windowsIme && (
              <span className="text-[11.5px] text-foreground-variant whitespace-nowrap overflow-hidden text-ellipsis min-w-0 flex-[0_1_auto]">
                {t(`settings.permissions.windowsIme.${windowsIme.state}`)}
              </span>
            )}
            <WindowsImeStatusPill status={windowsIme} />
          </div>
        </SettingRow>
      )}
      <SettingRow label={t("settings.permissions.networkLabel")}>
        <div className="flex gap-2 items-center justify-end w-full">
          {network && network.latencyMs != null && (
            <span className="text-[11px] text-foreground-variant">{network.latencyMs}ms</span>
          )}
          <NetworkStatusPill status={network} />
          {network && !network.online && (
            <button
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground-variant bg-transparent hover:bg-surface-variant transition-colors cursor-pointer"
              onClick={refreshNetwork}
            >
              {t("common.retry") ?? "重试"}
            </button>
          )}
        </div>
      </SettingRow>
    </div>
  );
}

function PermissionPill({ status }: { status: PermissionStatus | "loading" }) {
  const { t } = useTranslation();
  if (status === "loading") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status === "granted") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700 whitespace-nowrap shrink-0">
        <Icon name="check" size={11} />
        {t("settings.permissions.granted")}
      </span>
    );
  }
  if (status === "notApplicable") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
        {t("settings.permissions.notApplicable")}
      </span>
    );
  }
  if (status === "denied" || status === "restricted") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700 whitespace-nowrap shrink-0">
        {t("settings.permissions.denied")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
      {t("settings.permissions.indeterminate")}
    </span>
  );
}

function HotkeyStatusPill({ status }: { status: HotkeyStatus | null }) {
  const { t } = useTranslation();
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status.state === "installed") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700 whitespace-nowrap shrink-0">
        <Icon name="check" size={11} />
        {t("settings.permissions.hotkeyInstalled")}
      </span>
    );
  }
  if (status.state === "starting") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
        {t("settings.permissions.hotkeyStarting")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700 whitespace-nowrap shrink-0">
      {t("settings.permissions.hotkeyFailed")}
    </span>
  );
}

function WindowsImeStatusPill({ status }: { status: WindowsImeStatus | null }) {
  const { t } = useTranslation();
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status.state === "installed") {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700 whitespace-nowrap shrink-0">
        <Icon name="check" size={11} />
        {t("settings.permissions.windowsImeInstalled")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700 whitespace-nowrap shrink-0">
      {t("settings.permissions.windowsImeUnavailable")}
    </span>
  );
}

function NetworkStatusPill({ status }: { status: NetworkCheckResult | null }) {
  const { t } = useTranslation();
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-variant text-foreground-variant whitespace-nowrap shrink-0">
        {t("settings.permissions.checking")}
      </span>
    );
  }
  if (status.online) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700 whitespace-nowrap shrink-0">
        <Icon name="check" size={11} />
        {t("settings.permissions.networkOk")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700 whitespace-nowrap shrink-0">
      {t("settings.permissions.networkOffline") ?? "不可用"}
    </span>
  );
}
