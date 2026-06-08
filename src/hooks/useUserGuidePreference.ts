import { useState, useEffect, useCallback } from "react";
import { useModalStore } from "../store";

const USER_GUIDE_HIDE_ON_STARTUP_KEY = "press-insert-user-guide-hide-on-startup";
const LEGACY_USER_GUIDE_SEEN_KEY = "press-insert-welcome-seen";

function getHideUserGuideOnStartupPreference(): boolean {
  const savedPreference = localStorage.getItem(USER_GUIDE_HIDE_ON_STARTUP_KEY);
  if (savedPreference !== null) {
    return savedPreference === "true";
  }

  // Backward compatibility: previous versions used a one-time "welcome seen" key.
  return localStorage.getItem(LEGACY_USER_GUIDE_SEEN_KEY) === "true";
}

interface UseUserGuidePreferenceResult {
  hideUserGuideOnStartup: boolean;
  handleUserGuideModalClose: (hideOnStartup: boolean) => void;
  handleOpenUserGuide: () => void;
  isUserGuideModalOpen: boolean;
}

export function useUserGuidePreference(): UseUserGuidePreferenceResult {
  const [hideUserGuideOnStartup, setHideUserGuideOnStartup] = useState(getHideUserGuideOnStartupPreference);
  const isUserGuideModalOpen = useModalStore((state) => state.isModalOpen("userGuide"));
  const openModal = useModalStore((state) => state.openModal);
  const closeModal = useModalStore((state) => state.closeModal);
  const openUserGuideModal = useCallback(() => openModal("userGuide"), [openModal]);
  const closeUserGuideModal = useCallback(() => closeModal("userGuide"), [closeModal]);

  const persistUserGuidePreference = useCallback((hideOnStartup: boolean) => {
    setHideUserGuideOnStartup(hideOnStartup);
    localStorage.setItem(USER_GUIDE_HIDE_ON_STARTUP_KEY, String(hideOnStartup));
    localStorage.removeItem(LEGACY_USER_GUIDE_SEEN_KEY);
  }, []);

  const handleUserGuideModalClose = useCallback(
    (hideOnStartup: boolean) => {
      persistUserGuidePreference(hideOnStartup);
      closeUserGuideModal();
    },
    [persistUserGuidePreference, closeUserGuideModal],
  );

  const handleOpenUserGuide = useCallback(() => {
    openUserGuideModal();
  }, [openUserGuideModal]);

  // Auto-open user guide on first run (when preference hasn't been set)
  useEffect(() => {
    if (!getHideUserGuideOnStartupPreference()) {
      openUserGuideModal();
    }
  }, [openUserGuideModal]);

  return { hideUserGuideOnStartup, handleUserGuideModalClose, handleOpenUserGuide, isUserGuideModalOpen };
}
