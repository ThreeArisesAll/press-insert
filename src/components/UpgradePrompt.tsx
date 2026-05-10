/**
 * UpgradePrompt Component
 *
 * Displays a prompt for free users to upgrade to premium.
 */

import React, { useState } from "react";
import { CrownIcon, CheckIcon } from "./icons";
import ModalTemplate, {
  ModalActions,
  ModalButton,
  ModalSection,
} from "./modals/common/ModalTemplate";
import { useI18n } from "../i18n";
import { openPurchasePage } from "../utils/externalLinks";

// ============================================================================
// Types
// ============================================================================

export interface UpgradePromptProps {
  onClose?: () => void;
  onUpgrade?: () => void;
  feature?: string;
}

interface Feature {
  title: string;
  description: string;
}

// ============================================================================
// Component
// ============================================================================

export const UpgradePrompt: React.FC<UpgradePromptProps> = ({ onClose, onUpgrade, feature }) => {
  const { t } = useI18n();
  const [isClosing, setIsClosing] = useState(false);

  const handleClose = () => {
    if (!onClose) {
      return;
    }

    setIsClosing(true);
    setTimeout(() => {
      onClose();
    }, 200);
  };

  const handleUpgrade = () => {
    onUpgrade?.();
    void openPurchasePage();
  };

  const premiumFeatures: Feature[] = [
    {
      title: t("upgradePrompt.featureUnlimitedLibraries"),
      description: t("upgradePrompt.featureUnlimitedLibrariesDesc"),
    },
    {
      title: t("upgradePrompt.featurePrioritySupport"),
      description: t("upgradePrompt.featurePrioritySupportDesc"),
    },
    {
      title: t("upgradePrompt.featureEarlyAccess"),
      description: t("upgradePrompt.featureEarlyAccessDesc"),
    },
    {
      title: t("upgradePrompt.featureContinuousUpdates"),
      description: t("upgradePrompt.featureContinuousUpdatesDesc"),
    },
  ];

  return (
    <ModalTemplate
      isOpen
      onClose={handleClose}
      onConfirmShortcut={handleUpgrade}
      title={t("upgradePrompt.title")}
      description={
        feature ? t("upgradePrompt.featureDesc", { feature }) : t("upgradePrompt.description")
      }
      maxWidth="lg"
      titleAlign="center"
      showCloseButton={Boolean(onClose)}
      className={isClosing ? "opacity-0 transition-opacity duration-200" : ""}
    >
      <p className="text-center text-foreground-variant">
        {feature ? t("upgradePrompt.featureDesc", { feature }) : t("upgradePrompt.description")}
      </p>

      <ModalSection>
        <div className="space-y-2">
          {premiumFeatures.map((item) => (
            <div key={item.title} className="flex items-start gap-3 p-3 bg-surface rounded-xl">
              <div className="flex-shrink-0 p-2 rounded-lg bg-secondary/10 text-secondary">
                <CheckIcon className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <div className="font-medium text-foreground">{item.title}</div>
                <div className="text-sm text-foreground-variant">{item.description}</div>
              </div>
            </div>
          ))}
        </div>
      </ModalSection>

      {feature && (
        <div className="p-3 bg-surface-variant/50 rounded-xl">
          <div className="text-sm text-foreground-variant">
            {t("upgradePrompt.freeLimit", { feature })}
          </div>
          <div className="text-sm text-foreground mt-1">{t("upgradePrompt.freeLimitDesc")}</div>
        </div>
      )}

      <ModalActions>
        <ModalButton variant="surface" onClick={handleClose}>
          {t("upgradePrompt.skip")}
        </ModalButton>
        <ModalButton variant="secondary" onClick={handleUpgrade}>
          <CrownIcon className="w-5 h-5" />
          {t("upgradePrompt.upgrade")}
        </ModalButton>
      </ModalActions>

      <p className="text-center text-xs text-foreground-variant">{t("upgradePrompt.guarantee")}</p>
    </ModalTemplate>
  );
};

// ============================================================================
// Specialized Prompt Variants
// ============================================================================

interface LibraryLimitPromptProps {
  currentCount: number;
  limit: number;
  onClose?: () => void;
}

export const LibraryLimitPrompt: React.FC<LibraryLimitPromptProps> = ({
  currentCount,
  limit,
  onClose,
}) => {
  return (
    <UpgradePrompt
      feature={`Custom library limit reached (${currentCount}/${limit})`}
      onClose={onClose}
    />
  );
};

interface FeatureLockedPromptProps {
  featureName: string;
  onClose?: () => void;
}

export const FeatureLockedPrompt: React.FC<FeatureLockedPromptProps> = ({
  featureName,
  onClose,
}) => {
  return <UpgradePrompt feature={featureName} onClose={onClose} />;
};

export default UpgradePrompt;
