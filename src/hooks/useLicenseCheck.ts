/**
 * useLicenseCheck Hook
 *
 * Helper hook for free/premium gating checks.
 */

import { useLicenseLifecycle } from "./useLicenseLifecycle";

export interface UseLicenseCheckReturn {
  canCreateLibrary: boolean;
  libraryCountText: string;
  showUpgradePrompt: () => void;
  isPremium: boolean;
}

export const useLicenseCheck = (currentCustomLibraryCount: number): UseLicenseCheckReturn => {
  const { isPremium } = useLicenseLifecycle();
  const maxFreeLibraries = 1;

  const canCreateLibrary = isPremium || currentCustomLibraryCount < maxFreeLibraries;

  const libraryCountText = isPremium
    ? "Infinite"
    : `${currentCustomLibraryCount}/${maxFreeLibraries}`;

  const showUpgradePrompt = () => {
    window.dispatchEvent(
      new CustomEvent("show-upgrade-prompt", {
        detail: {
          feature: `Custom library limit reached (${currentCustomLibraryCount}/${maxFreeLibraries})`,
        },
      })
    );
  };

  return {
    canCreateLibrary,
    libraryCountText,
    showUpgradePrompt,
    isPremium,
  };
};

export default useLicenseCheck;
