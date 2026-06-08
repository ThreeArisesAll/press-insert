/**
 * ShortcutLayer — registers global keyboard shortcuts
 *
 * Encapsulates ESC key interception, global app shortcuts, and quick insert
 * key handling. Renders children without adding any DOM elements.
 */

import { useCallback } from "react";
import type { Content, ContentId } from "./types";
import { useEscKeyInterceptor } from "./hooks/useEscKeyInterceptor";
import { useGlobalAppShortcuts } from "./hooks/useGlobalAppShortcuts";
import { useQuickInsertKeyHandler } from "./hooks/useQuickInsertKeyHandler";
import { useModalStore, useNotificationStore } from "./store";

interface ShortcutLayerProps {
  children: React.ReactNode;
  isSearchActive: boolean;
  sortedSearchResults: Content[];
  currentLibraryContentIds: ContentId[];
  onMoveLibraryLeft: (libraryId: string) => void;
  onMoveLibraryRight: (libraryId: string) => void;
}

export function ShortcutLayer({
  children,
  isSearchActive,
  sortedSearchResults,
  currentLibraryContentIds,
  onMoveLibraryLeft,
  onMoveLibraryRight,
}: ShortcutLayerProps) {
  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const showAppNotice = useCallback(
    (message: string, type: "info" | "error" = "info") => {
      enqueueNotification({ message, type });
    },
    [enqueueNotification],
  );

  const openModal = useModalStore((state) => state.openModal);
  const closeModal = useModalStore((state) => state.closeModal);
  const isLicenseManagerOpen = useModalStore((state) => state.isModalOpen("licenseManager"));
  const openCreateLibraryModal = useCallback(() => openModal("createLibrary"), [openModal]);
  const openCreateContentModal = useCallback(() => openModal("createContent"), [openModal]);
  const closeLicenseManager = useCallback(() => closeModal("licenseManager"), [closeModal]);

  useEscKeyInterceptor();

  useGlobalAppShortcuts({
    isLicenseManagerOpen,
    openCreateLibraryModal,
    openCreateContentModal,
    closeLicenseManager,
    isSearchActive,
    sortedSearchResults,
    currentLibraryContentIds,
    onMoveLibraryLeft,
    onMoveLibraryRight,
  });

  useQuickInsertKeyHandler({
    onInserted: (result) => {
      if (result.needs_manual_paste) {
        showAppNotice(
          result.message || "Manual paste required. Press your configured paste shortcut to paste.",
          "info",
        );
      }
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  return <>{children}</>;
}
