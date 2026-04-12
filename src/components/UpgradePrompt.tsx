/**
 * UpgradePrompt Component
 *
 * Displays a prompt for free users to upgrade to premium.
 */

import React, { useState } from 'react';
import { CrownIcon, CheckIcon } from './icons';
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from './modals/ModalTemplate';
import { openPurchasePage } from '../utils/externalLinks';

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

export const UpgradePrompt: React.FC<UpgradePromptProps> = ({
  onClose,
  onUpgrade,
  feature,
}) => {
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
      title: 'Unlimited Custom Libraries',
      description: 'Create any number of custom content libraries to better organize your content.',
    },
    {
      title: 'Priority Support',
      description: 'Get faster technical support responses.',
    },
    {
      title: 'Early Access to Features',
      description: 'Try upcoming features before general release.',
    },
    {
      title: 'Continuous Updates',
      description: 'Receive ongoing improvements and updates.',
    },
  ];

  return (
    <ModalTemplate
      isOpen
      onClose={handleClose}
      onConfirmShortcut={handleUpgrade}
      title="Upgrade to Press Insert Pro"
      description={feature
        ? `Unlock ${feature} for the complete experience.`
        : 'Unlock all premium features and boost your productivity.'}
      maxWidth="lg"
      titleAlign="center"
      showCloseButton={Boolean(onClose)}
      className={isClosing ? 'opacity-0 transition-opacity duration-200' : ''}
    >
      <p className="text-center text-foreground-variant">
        {feature
          ? `Unlock "${feature}" for the complete experience.`
          : 'Unlock all premium features and boost your productivity.'}
      </p>

      <ModalSection>
        <div className="space-y-2">
          {premiumFeatures.map((item) => (
            <div
              key={item.title}
              className="flex items-start gap-3 p-3 bg-surface rounded-xl"
            >
              <div className="flex-shrink-0 p-2 rounded-lg bg-secondary/10 text-secondary">
                <CheckIcon className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <div className="font-medium text-foreground">{item.title}</div>
                <div className="text-sm text-foreground-variant">
                  {item.description}
                </div>
              </div>
            </div>
          ))}
        </div>
      </ModalSection>

      {feature && (
        <div className="p-3 bg-surface-variant/50 rounded-xl">
          <div className="text-sm text-foreground-variant">
            Free version limit: {feature}
          </div>
          <div className="text-sm text-foreground mt-1">
            Use this feature without limits after upgrading to Pro.
          </div>
        </div>
      )}

      <ModalActions>
        <ModalButton variant="surface" onClick={handleClose}>
          Skip for Now
        </ModalButton>
        <ModalButton variant="secondary" onClick={handleUpgrade}>
          <CrownIcon className="w-5 h-5" />
          Upgrade Now
        </ModalButton>
      </ModalActions>

      <p className="text-center text-xs text-foreground-variant">
        One-time purchase, lifetime use - 30-day money-back guarantee
      </p>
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
  return (
    <UpgradePrompt
      feature={featureName}
      onClose={onClose}
    />
  );
};

export default UpgradePrompt;
