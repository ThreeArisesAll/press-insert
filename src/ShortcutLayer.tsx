/**
 * ShortcutLayer — registers global keyboard shortcuts
 *
 * Encapsulates ESC key interception, global app shortcuts, and quick insert
 * key handling. Renders children without adding any DOM elements.
 */

import type { Content, ContentId } from "./types";
import { useEscKeyInterceptor } from "./hooks/useEscKeyInterceptor";
import { useGlobalAppShortcuts } from "./hooks/useGlobalAppShortcuts";
import { useQuickInsertKeyHandler } from "./hooks/useQuickInsertKeyHandler";
import { useNotificationStore } from "./store";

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

  useEscKeyInterceptor();

  useGlobalAppShortcuts({
    isSearchActive,
    sortedSearchResults,
    currentLibraryContentIds,
    onMoveLibraryLeft,
    onMoveLibraryRight,
  });

  useQuickInsertKeyHandler({
    onInserted: (result) => {
      if (result.needs_manual_paste) {
        enqueueNotification({
          message: result.message || "Manual paste required. Press your configured paste shortcut to paste.",
          type: "info",
        });
      }
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      enqueueNotification({ message: message || "Failed to insert content.", type: "error" });
    },
  });

  return <>{children}</>;
}
