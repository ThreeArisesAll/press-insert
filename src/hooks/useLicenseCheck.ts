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
  isPro: boolean;
}

export const useLicenseCheck = (currentCustomLibraryCount: number): UseLicenseCheckReturn => {
  const { isPro } = useLicenseLifecycle();
  const maxFreeLibraries = 1;

  const canCreateLibrary = isPro || currentCustomLibraryCount < maxFreeLibraries;

  const libraryCountText = isPro ? "Infinite" : `${currentCustomLibraryCount}/${maxFreeLibraries}`;

  const showUpgradePrompt = () => {
    window.dispatchEvent(
      new CustomEvent("show-upgrade-prompt", {
        detail: { feature: `Custom library limit reached (${currentCustomLibraryCount}/${maxFreeLibraries})` },
      }),
    );
  };

  return { canCreateLibrary, libraryCountText, showUpgradePrompt, isPro };
};

export default useLicenseCheck;
