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
import { useLicenseStore, useIsPro } from "../store/useLicenseStore";
import type { License } from "../types";
import { detectOS } from "../lib/detectOS";
import { purchasePro, restorePurchases } from "../api";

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
    error instanceof Error ? error.message
    : typeof error === "string" ? error
    : "";
  const message = rawMessage.trim();

  if (!message) {
    return ACTIVATION_FAILED_MESSAGE;
  }

  const detailMessage = message.replace(/^activation failed[\s.:]*/i, "").trim();

  if (!detailMessage) {
    return ACTIVATION_FAILED_MESSAGE;
  }

  return detailMessage.toLowerCase() === ACTIVATION_FAILED_MESSAGE.toLowerCase() ?
      ACTIVATION_FAILED_MESSAGE
    : normalizeActivationErrorCasing(detailMessage);
}

// Machine code display removed by policy

export const LicenseManager: React.FC<LicenseManagerProps> = ({ onClose }) => {
  const { t } = useI18n();
  const license = useLicenseStore((state) => state.license);
  const isPro = useIsPro();
  const activateLicense = useLicenseStore((state) => state.activateLicense);
  const refreshLicenseLifecycle = useLicenseStore((state) => state.refreshLicenseLifecycle);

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

  const isMac = detectOS() === "mac";

  const [isPurchasing, setIsPurchasing] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);

  const handlePurchase = async () => {
    setIsPurchasing(true);
    setMessage(null);
    try {
      const result = await purchasePro();
      if (result.success) {
        await refreshLicenseLifecycle();
      } else {
        setMessage({ type: "error", text: result.message });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : t("license.purchaseFailed");
      setMessage({ type: "error", text: msg });
    } finally {
      setIsPurchasing(false);
    }
  };

  const handleRestore = async () => {
    setIsRestoring(true);
    setMessage(null);
    try {
      await restorePurchases();
      await refreshLicenseLifecycle();
      setMessage({ type: "success", text: t("license.restoreSuccess") });
    } catch (error) {
      const msg = error instanceof Error ? error.message : t("license.restoreFailed");
      setMessage({ type: "error", text: msg });
    } finally {
      setIsRestoring(false);
    }
  };

  const lifecycleUI: Record<
    LifecycleStatus,
    { label: string; description: string; containerClass: string; badgeClass: string }
  > = {
    active: {
      label: t("license.active"),
      description: t("license.proActive"),
      containerClass: "bg-green-600/20",
      badgeClass: "text-green-600",
    },
    offline_grace_expired: {
      label: t("license.offlineGraceExpired"),
      description: t("license.offlineGraceExpiredDescription"),
      containerClass: "bg-destructive/20",
      badgeClass: "text-destructive",
    },
    inactive: {
      label: t("license.inactive"),
      description: t("license.inactiveDescription"),
      containerClass: "bg-foreground/20",
      badgeClass: "text-background",
    },
  };

  return (
    <ModalTemplate
      isOpen
      onClose={onClose ?? (() => {})}
      closeSound={isPro ? "/sounds/success-3.mp3" : "/sounds/cancel-1.mp3"}
      onConfirmShortcut={!isPro && !isMac ? handleActivate : undefined}
      isConfirmShortcutDisabled={!isPro && !isMac && (isActivating || !licenseKey.trim())}
      title={t("license.title")}
      description={t("license.description")}
      maxWidth="md"
      showCloseButton={Boolean(onClose)}
    >
      {isLoading ?
        <div className="flex items-center justify-center">
          <div className="animate-spin w-6 h-6 border-2 border-secondary border-t-transparent rounded-full" />
        </div>
      : <div className="space-y-4">
          <div className={`rounded-xl p-4 perfect-flat ${lifecycleUI[lifecycleStatus].containerClass}`}>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <div className="text-sm text-foreground mb-1">{t("license.statusSection")}</div>
                <div className="text-xs text-foreground-variant">{lifecycleUI[lifecycleStatus].description}</div>
              </div>
              <div className={`text-sm ${lifecycleUI[lifecycleStatus].badgeClass}`}>
                {lifecycleUI[lifecycleStatus].label}
              </div>
            </div>
          </div>

          {!isPro &&
            (isMac ?
              <div className="space-y-4">
                <ModalButton
                  variant="secondary"
                  className="w-full perfect-flat !rounded-xl !p-4"
                  onClick={handlePurchase}
                  disabled={isPurchasing}
                >
                  {isPurchasing ? t("license.purchasing") : t("license.purchase")}
                </ModalButton>
                <ModalButton
                  variant="secondary"
                  className="w-full perfect-flat !rounded-xl !p-4"
                  onClick={handleRestore}
                  disabled={isRestoring}
                >
                  {isRestoring ? t("license.restoring") : t("license.restorePurchases")}
                </ModalButton>
              </div>
            : <div className="space-y-4">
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
                  className="w-full perfect-flat !rounded-xl !p-4"
                  onClick={handleActivate}
                  disabled={isActivating || !licenseKey.trim()}
                >
                  {isActivating ? t("license.activating") : t("license.activate")}
                </ModalButton>
              </div>)}

          {message && (
            <ModalAlert tone={message.type === "success" ? "success" : "destructive"}>{message.text}</ModalAlert>
          )}
        </div>
      }
    </ModalTemplate>
  );
};

export default LicenseManager;
