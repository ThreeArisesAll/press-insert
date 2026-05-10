/**
 * LicenseManager Component
 *
 * Displays license status and provides one-time activation interface.
 * License migration/deactivation is intentionally disabled for single-device policy.
 */

import React, { useEffect, useMemo, useState } from "react";
import ModalTemplate, { ModalButton } from "./modals/common/ModalTemplate";
import ModalAlert from "./modals/common/ModalAlert";
import { useI18n } from "../i18n";
import { useAppStore } from "../store";
import type { License } from "../types";

export interface LicenseManagerProps {
  onClose?: () => void;
}

type LifecycleStatus = "active" | "offline_grace_expired" | "inactive";
const ACTIVATION_FAILED_MESSAGE = "Activation failed";

function resolveLifecycleStatus(license: License | null): LifecycleStatus {
  if (license?.validation_status === "offline_grace_expired") {
    return "offline_grace_expired";
  }
  if (license?.is_active) {
    return "active";
  }
  return "inactive";
}

function normalizeActivationError(message: string): string {
  const normalized = message.toLowerCase();
  if (
    normalized.includes("another device") ||
    (normalized.includes("already") && normalized.includes("device")) ||
    normalized.includes("bound")
  ) {
    // This function is called outside of React context, so we return a placeholder
    // that gets resolved in the LicenseManager component via t()
    return "__already_bound__";
  }

  return message;
}

function normalizeActivationErrorCasing(message: string): string {
  return message.replace(/^[a-z]/, (match) => match.toUpperCase());
}

function formatActivationErrorMessage(error: unknown): string {
  const rawMessage =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const message = rawMessage.trim();

  if (!message) {
    return ACTIVATION_FAILED_MESSAGE;
  }

  const detailMessage = message.replace(/^activation failed[\s.:]*/i, "").trim();

  if (!detailMessage) {
    return ACTIVATION_FAILED_MESSAGE;
  }

  return detailMessage.toLowerCase() === ACTIVATION_FAILED_MESSAGE.toLowerCase()
    ? ACTIVATION_FAILED_MESSAGE
    : normalizeActivationErrorCasing(detailMessage);
}

// Machine code display removed by policy

export const LicenseManager: React.FC<LicenseManagerProps> = ({ onClose }) => {
  const { t } = useI18n();
  const license = useAppStore((state) => state.license);
  const isPremium = useAppStore((state) => state.isPremium);
  const activateLicense = useAppStore((state) => state.activateLicense);
  const refreshLicenseLifecycle = useAppStore((state) => state.refreshLicenseLifecycle);

  const [licenseKey, setLicenseKey] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isActivating, setIsActivating] = useState<boolean>(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const lifecycleStatus = useMemo(() => resolveLifecycleStatus(license), [license]);

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      setIsLoading(true);
      setMessage(null);

      try {
        await refreshLicenseLifecycle();
      } catch (error) {
        if (!cancelled) {
          const errorMsg = error instanceof Error ? error.message : "Failed to load license info";
          setMessage({ type: "error", text: errorMsg });
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [refreshLicenseLifecycle]);

  const handleActivate = async () => {
    if (!licenseKey.trim()) {
      setMessage({ type: "error", text: t("license.enterKeyError") });
      return;
    }

    setIsActivating(true);
    setMessage(null);

    try {
      const result = await activateLicense(licenseKey.trim());
      if (result.success) {
        setMessage({ type: "success", text: result.message });
        setLicenseKey("");
      } else {
        const normalized = normalizeActivationError(result.message);
        setMessage({
          type: "error",
          text: normalized === "__already_bound__" ? t("license.alreadyBound") : normalized,
        });
      }
    } catch (error) {
      setMessage({ type: "error", text: formatActivationErrorMessage(error) });
    } finally {
      setIsActivating(false);
    }
  };

  const lifecycleUI: Record<
    LifecycleStatus,
    {
      label: string;
      description: string;
      containerClass: string;
      badgeClass: string;
    }
  > = {
    active: {
      label: t("license.active"),
      description: t("license.proActive"),
      containerClass: "bg-green-500/10",
      badgeClass: "text-green-500",
    },
    offline_grace_expired: {
      label: t("license.offlineGraceExpired"),
      description: "Offline Grace Expired",
      containerClass: "bg-error/10",
      badgeClass: "text-error",
    },
    inactive: {
      label: t("license.inactive"),
      description: "Inactive",
      containerClass: "bg-surface-variant",
      badgeClass: "text-foreground-variant",
    },
  };

  return (
    <ModalTemplate
      isOpen
      onClose={onClose ?? (() => {})}
      onConfirmShortcut={!isPremium ? handleActivate : undefined}
      isConfirmShortcutDisabled={!isPremium && (isActivating || !licenseKey.trim())}
      title={t("license.title")}
      description={t("license.description")}
      maxWidth="md"
      showCloseButton={Boolean(onClose)}
    >
      {isLoading ? (
        <div className="flex items-center justify-center">
          <div className="animate-spin w-6 h-6 border-2 border-secondary border-t-transparent rounded-full" />
        </div>
      ) : (
        <div className="space-y-4">
          <div
            className={`rounded-xl p-4 perfect-flat ${lifecycleUI[lifecycleStatus].containerClass}`}
          >
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <div className="font-medium text-foreground mb-2">{t("license.statusSection")}</div>
                <div className="text-sm text-foreground-variant">
                  {lifecycleUI[lifecycleStatus].description}
                </div>
              </div>
              <div className={`text-sm font-medium ${lifecycleUI[lifecycleStatus].badgeClass}`}>
                {lifecycleUI[lifecycleStatus].label}
              </div>
            </div>
          </div>

          {!isPremium && (
            <div className="space-y-4">
              <input
                type="text"
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value)}
                placeholder={t("license.enterKey")}
                className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
                disabled={isActivating}
              />
              <ModalButton
                variant="secondary"
                className="w-full perfect-flat"
                onClick={handleActivate}
                disabled={isActivating || !licenseKey.trim()}
              >
                {isActivating ? t("license.activating") : t("license.activate")}
              </ModalButton>
            </div>
          )}

          {message && (
            <ModalAlert tone={message.type === "success" ? "success" : "destructive"}>
              {message.text}
            </ModalAlert>
          )}

          {!isPremium && (
            <div className="text-center">
              <a
                href="https://press-insert.threeaa.com#pricing"
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground hover:text-secondary text-sm transition-colors duration-200 perfect-flat"
              >
                {t("license.getPro")}
              </a>
            </div>
          )}
        </div>
      )}
    </ModalTemplate>
  );
};

export default LicenseManager;
