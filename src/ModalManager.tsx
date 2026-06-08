/**
 * ModalManager — renders all lazy-loaded modal dialogs
 *
 * Manages the mounting and prop wiring for all application modals.
 * Reads modal state from the unified Map-based useModalStore and receives
 * handler props from AppShell. Uses useLibraryRefresh internally since
 * its output is exclusively consumed by modals.
 *
 * Adding a new modal:
 *   1. Create the component file
 *   2. Register it in src/constants/modalRegistry.ts (ModalId + lazy import)
 *   3. If it needs external props, add a case in getModalProps() below
 */

import React, { Suspense } from "react";
import type { LibraryId } from "./types";
import { asLibraryId } from "./types";
import {
  useIsPro,
  useAppLibraryViewData,
  useModalStore,
} from "./store";
import { useLibraryStore } from "./store/useLibraryStore";
import { useTemplateVariablesStore } from "./store/useTemplateVariablesStore";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { modalRegistry } from "./constants/modalRegistry";
import type { ModalId } from "./constants/modalRegistry";

// ─── Modal Props Map ────────────────────────────────────────────────────
// Maps each ModalId to the props its component expects.  Modals that read
// all their state from stores receive an empty props object.

import type { SettingsCenterModalProps } from "./components/modals/SettingsCenterModal";
import type { CreateLibraryModalProps } from "./components/modals/CreateLibraryModal";
import type { RenameLibraryModalProps } from "./components/modals/RenameLibraryModal";
import type { DeleteLibraryModalProps } from "./components/modals/DeleteLibraryModal";
import type { ClearLibraryModalProps } from "./components/modals/ClearLibraryModal";
import type { LibraryImportExportWizardModalProps } from "./components/modals/LibraryImportExportWizardModal";
import type { MoveContentModalProps } from "./components/modals/MoveContentModal";
import type { UserGuideModalProps } from "./components/modals/UserGuideModal";
import type { LicenseManagerProps } from "./components/LicenseManager";

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
type EmptyProps = {};

export type ModalPropsMap = {
  settingsCenter: SettingsCenterModalProps;
  licenseManager: LicenseManagerProps;
  userGuide: UserGuideModalProps;
  createLibrary: CreateLibraryModalProps;
  renameLibrary: RenameLibraryModalProps;
  deleteLibrary: DeleteLibraryModalProps;
  clearLibrary: ClearLibraryModalProps;
  importExportWizard: LibraryImportExportWizardModalProps;
  moveContent: MoveContentModalProps;
  createContent: EmptyProps;
  editContent: EmptyProps;
  deleteContent: EmptyProps;
  fullTextEditor: EmptyProps;
  templateVariables: EmptyProps;
};

export interface ModalManagerProps {
  handleCreateLibrary: (name: string) => Promise<void>;
  handleRenameLibrary: (libraryId: number, name: string) => Promise<void>;
  handleDeleteLibrary: (libraryId: number) => Promise<void>;
  handleClearLibrarySuccess: () => void;
  handleMoveContents: (contentIds: number[], toLibraryId: number) => Promise<void>;
  handleUserGuideModalClose: (hideOnStartup: boolean) => void;
  hideUserGuideOnStartup: boolean;
  isUserGuideModalOpen: boolean;
  handleOpenUserGuide: () => void;
}

export function ModalManager({
  handleCreateLibrary,
  handleRenameLibrary,
  handleDeleteLibrary,
  handleClearLibrarySuccess,
  handleMoveContents,
  handleUserGuideModalClose,
  hideUserGuideOnStartup,
  isUserGuideModalOpen,
  handleOpenUserGuide,
}: ModalManagerProps) {
  // ========================================================================
  // Modal Store — unified Map-based open-modals tracking
  // ========================================================================

  const openModals = useModalStore((state) => state.openModals);
  const closeModal = useModalStore((state) => state.closeModal);
  const openModal = useModalStore((state) => state.openModal);

  const isTemplateVariablesModalOpen = useTemplateVariablesStore(
    (state) => state.activeDialogMode === "inline" && state.isOpen,
  );

  // ========================================================================
  // Domain data — read from stores for modal props
  // ========================================================================

  const { contentCountByLibrary, currentContents, customLibraryCount, libraryById } = useAppLibraryViewData();
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);

  // ========================================================================
  // UI Preferences — read from stores for modals that need them
  // ========================================================================

  const isPro = useIsPro();

  // ========================================================================
  // Library refresh — exclusively used by ImportExportWizard
  // ========================================================================

  const { reloadAllDataAfterImport } = useLibraryRefresh();

  // ========================================================================
  // Derived values from modal params
  // ========================================================================

  const renameLibraryParams = openModals.get("renameLibrary")?.params;
  const renamingLibraryId = renameLibraryParams?.libraryId as LibraryId | undefined;
  const renamingLibraryInfo = renamingLibraryId ? (libraryById.get(renamingLibraryId) ?? null) : null;

  const deleteLibraryParams = openModals.get("deleteLibrary")?.params;
  const deletingLibraryId = deleteLibraryParams?.libraryId as LibraryId | undefined;
  const deletingLibraryInfo = deletingLibraryId ? (libraryById.get(deletingLibraryId) ?? null) : null;

  // ========================================================================
  // Props factory — maps ModalId to its expected component props.
  // Modals that receive no external props (read from stores directly) return
  // an empty object so React.createElement still passes something minimal.
  // ========================================================================

  function getModalProps(id: ModalId): ModalPropsMap[ModalId] {
    switch (id) {
      case "settingsCenter":
        return {
          isOpen: true,
          onClose: () => closeModal("settingsCenter"),
          onOpenImportExportWizard: () => openModal("importExportWizard"),
          onOpenUserGuide: handleOpenUserGuide,
          onOpenLicenseManager: () => openModal("licenseManager"),
        };

      case "licenseManager":
        return { onClose: () => closeModal("licenseManager") };

      case "userGuide":
        return {
          isOpen: true,
          onClose: handleUserGuideModalClose,
          onCreateLibrary: () => openModal("settingsCenter"),
          defaultHideOnStartup: hideUserGuideOnStartup,
        };

      case "createLibrary":
        return {
          isOpen: true,
          onClose: () => closeModal("createLibrary"),
          onCreateLibrary: handleCreateLibrary,
          customLibraryCount,
          isProUser: isPro,
        };

      case "renameLibrary":
        return {
          isOpen: true,
          onClose: () => closeModal("renameLibrary"),
          onRenameLibrary: (libraryId: string, name: string) =>
            handleRenameLibrary(parseInt(libraryId, 10), name),
          libraryId: renamingLibraryId?.toString() || "",
          libraryName: renamingLibraryInfo?.name || "",
        };

      case "deleteLibrary":
        return {
          isOpen: true,
          onClose: () => closeModal("deleteLibrary"),
          onDeleteLibrary: (libraryId: string) => handleDeleteLibrary(asLibraryId(parseInt(libraryId, 10))),
          libraryId: deletingLibraryId?.toString() ?? "",
          libraryName: deletingLibraryInfo?.name ?? "",
          isClipboardHistory: deletingLibraryInfo?.library_type === "clipboard",
          contentCount: deletingLibraryId != null ? (contentCountByLibrary.get(deletingLibraryId) ?? 0) : 0,
        };

      case "clearLibrary":
        return {
          isOpen: true,
          onClose: () => closeModal("clearLibrary"),
          libraryId: asLibraryId(Number(selectedLibraryId)),
          libraryName: selectedLibraryId != null ? (libraryById.get(selectedLibraryId)?.name ?? "") : "",
          contentCount: currentContents.length,
          onSuccess: handleClearLibrarySuccess,
        };

      case "importExportWizard":
        return {
          isOpen: true,
          onClose: () => closeModal("importExportWizard"),
          onImportFinished: reloadAllDataAfterImport,
          isProUser: isPro,
        };

      case "moveContent":
        return { onMoveContent: handleMoveContents };

      // Modals that read all their state from stores — no external props needed
      case "createContent":
      case "editContent":
      case "deleteContent":
      case "fullTextEditor":
      case "templateVariables":
      default:
        return {};
    }
  }

  // ========================================================================
  // Render — iterate registry and render open modals dynamically
  // ========================================================================

  return (
    <Suspense fallback={null}>
      {modalRegistry.getAll().map((def) => {
        // Determine if this modal is open
        let isOpen = false;

        if (def.id === "userGuide") {
          // UserGuide open state comes from props
          isOpen = isUserGuideModalOpen;
        } else if (def.id === "templateVariables") {
          // TemplateVariables is managed by its own store
          isOpen = isTemplateVariablesModalOpen;
        } else {
          isOpen = openModals.has(def.id);
        }

        if (!isOpen) return null;

        const props = getModalProps(def.id);
        return React.createElement(def.component, { key: def.id, ...props });
      })}
    </Suspense>
  );
}
