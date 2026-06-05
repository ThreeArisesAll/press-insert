/**
 * AppShortcuts — headless side-effect component
 *
 * Wires up the global keyboard handling that previously inlined in App.tsx:
 *   - useEscKeyInterceptor (escape key arbitration across modes)
 *   - useGlobalAppShortcuts (Cmd/Ctrl+ shortcuts, arrow-key library nav)
 *
 * Returns null. All keyboard behaviour is preserved by calling the same
 * hooks the orchestrator used previously, with the same prop surface.
 */

import { useEscKeyInterceptor } from "./hooks/useEscKeyInterceptor";
import { useGlobalAppShortcuts } from "./hooks/useGlobalAppShortcuts";
import type { Content } from "./types";

export interface AppShortcutsProps {
  isLicenseManagerOpen: boolean;
  openCreateLibraryModal: () => void;
  openCreateContentModal: () => void;
  closeLicenseManager: () => void;
  isSearchActive: boolean;
  sortedSearchResults: Content[];
  currentLibraryContentIds: number[];
  onMoveLibraryLeft: (libraryId: string) => void;
  onMoveLibraryRight: (libraryId: string) => void;
}

export function AppShortcuts({
  isLicenseManagerOpen,
  openCreateLibraryModal,
  openCreateContentModal,
  closeLicenseManager,
  isSearchActive,
  sortedSearchResults,
  currentLibraryContentIds,
  onMoveLibraryLeft,
  onMoveLibraryRight,
}: AppShortcutsProps) {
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
  return null;
}
