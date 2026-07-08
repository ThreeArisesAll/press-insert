import { useState, useEffect, useCallback } from "react";
import { useModalStore } from "../store";

const USER_GUIDE_HIDE_ON_STARTUP_KEY = "press-insert-user-guide-hide-on-startup";
const LEGACY_USER_GUIDE_SEEN_KEY = "press-insert-welcome-seen";

function getHideUserGuideOnStartupPreference(): boolean {
  const savedPreference = localStorage.getItem(USER_GUIDE_HIDE_ON_STARTUP_KEY);
  if (savedPreference !== null) {
    return savedPreference === "true";
  }

  return localStorage.getItem(LEGACY_USER_GUIDE_SEEN_KEY) === "true";
}

export function useUserGuidePreference() {
  const [hideUserGuideOnStartup, setHideUserGuideOnStartup] = useState(getHideUserGuideOnStartupPreference);
  const isUserGuideModalOpen = useModalStore((state) => state.isModalOpen("userGuide"));
  const openModal = useModalStore((state) => state.openModal);
  const closeModal = useModalStore((state) => state.closeModal);

  const handleUserGuideModalClose = useCallback(
    (hideOnStartup: boolean) => {
      setHideUserGuideOnStartup(hideOnStartup);
      localStorage.setItem(USER_GUIDE_HIDE_ON_STARTUP_KEY, String(hideOnStartup));
      localStorage.removeItem(LEGACY_USER_GUIDE_SEEN_KEY);
      closeModal("userGuide");
    },
    [closeModal],
  );

  const handleOpenUserGuide = useCallback(() => openModal("userGuide"), [openModal]);

  useEffect(() => {
    if (!getHideUserGuideOnStartupPreference()) {
      openModal("userGuide");
    }
  }, [openModal]);

  return { hideUserGuideOnStartup, handleUserGuideModalClose, handleOpenUserGuide, isUserGuideModalOpen };
}
