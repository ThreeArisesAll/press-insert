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
 *   2. Add an entry in src/constants/modalRegistry.ts (ModalId + lazy import)
 *   3. If it needs external props, add a case in getModalProps() below
 */

import React, { Suspense } from "react";
import type {
  AiEngineConfig,
  AiEngineConfigPersistence,
  AiProviderConfig,
  AiValidateProviderResult,
  LibraryId,
} from "./types";
import { asLibraryId } from "./types";
import { useIsPro, useAppLibraryViewData, useModalStore } from "./store";
import { useLibraryStore } from "./store/useLibraryStore";
import { useTemplateVariablesStore } from "./store/useTemplateVariablesStore";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { modalRegistry } from "./constants/modalRegistry";
import type { ModalId } from "./constants/modalRegistry";

import type { SettingsCenterModalProps } from "./components/modals/SettingsCenterModal";
import type { CreateLibraryModalProps } from "./components/modals/CreateLibraryModal";
import type { RenameLibraryModalProps } from "./components/modals/RenameLibraryModal";
import type { DeleteLibraryModalProps } from "./components/modals/DeleteLibraryModal";
import type { ClearLibraryModalProps } from "./components/modals/ClearLibraryModal";
import type { LibraryImportExportWizardModalProps } from "./components/modals/LibraryImportExportWizardModal";
import type { UserGuideModalProps } from "./components/modals/UserGuideModal";
import type { LicenseManagerProps } from "./components/LicenseManager";

type ModalPropsMap = {
  settingsCenter: SettingsCenterModalProps;
  licenseManager: LicenseManagerProps;
  userGuide: UserGuideModalProps;
  createLibrary: CreateLibraryModalProps;
  renameLibrary: RenameLibraryModalProps;
  deleteLibrary: DeleteLibraryModalProps;
  clearLibrary: ClearLibraryModalProps;
  importExportWizard: LibraryImportExportWizardModalProps;
  createContent: Record<string, never>;
  editContent: Record<string, never>;
  deleteContent: Record<string, never>;
  fullTextEditor: Record<string, never>;
  templateVariables: Record<string, never>;
  findLostFiles: Record<string, never>;
};

export interface ModalManagerProps {
  aiEngineConfig: AiEngineConfig;
  aiConfigPersistence: AiEngineConfigPersistence;
  isAiEngineConfigLoaded: boolean;
  handleAiEngineConfigChange: (config: AiEngineConfig) => void;
  handleValidateAiProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
  handleCreateLibrary: (name: string) => Promise<void>;
  handleRenameLibrary: (libraryId: number, name: string) => Promise<void>;
  handleDeleteLibrary: (libraryId: number) => Promise<void>;
  handleClearLibrarySuccess: () => void;
  handleUserGuideModalClose: (hideOnStartup: boolean) => void;
  hideUserGuideOnStartup: boolean;
  isUserGuideModalOpen: boolean;
  handleOpenUserGuide: () => void;
}

export function ModalManager({
  aiEngineConfig,
  aiConfigPersistence,
  isAiEngineConfigLoaded,
  handleAiEngineConfigChange,
  handleValidateAiProvider,
  handleCreateLibrary,
  handleRenameLibrary,
  handleDeleteLibrary,
  handleClearLibrarySuccess,
  handleUserGuideModalClose,
  hideUserGuideOnStartup,
  isUserGuideModalOpen,
  handleOpenUserGuide,
}: ModalManagerProps) {
  const openModals = useModalStore((state) => state.openModals);
  const closeModal = useModalStore((state) => state.closeModal);
  const openModal = useModalStore((state) => state.openModal);

  const isTemplateVariablesModalOpen = useTemplateVariablesStore((state) => state.isOpen);

  const { contentCountByLibrary, currentContents, customLibraryCount, libraryById } = useAppLibraryViewData();
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);

  const isPro = useIsPro();

  const { reloadAllData } = useLibraryRefresh();

  const renameLibraryParams = openModals.get("renameLibrary");
  const renamingLibraryId = renameLibraryParams?.libraryId as LibraryId | undefined;
  const renamingLibraryInfo = renamingLibraryId ? (libraryById.get(renamingLibraryId) ?? null) : null;

  const deleteLibraryParams = openModals.get("deleteLibrary");
  const deletingLibraryId = deleteLibraryParams?.libraryId as LibraryId | undefined;
  const deletingLibraryInfo = deletingLibraryId ? (libraryById.get(deletingLibraryId) ?? null) : null;

  function getModalProps(id: ModalId): ModalPropsMap[ModalId] {
    switch (id) {
      case "settingsCenter":
        return {
          aiEngineConfig,
          aiConfigPersistence,
          isAiEngineConfigLoaded,
          onAiEngineConfigChange: handleAiEngineConfigChange,
          onValidateAiProvider: handleValidateAiProvider,
          isOpen: true,
          onClose: () => closeModal("settingsCenter"),
          onOpenImportExportWizard: () => openModal("importExportWizard"),
          onOpenUserGuide: handleOpenUserGuide,
          onOpenLicenseManager: () => openModal("licenseManager"),
        };

      case "licenseManager":
        return { onClose: () => closeModal("licenseManager") };

      case "userGuide":
        return { isOpen: true, onClose: handleUserGuideModalClose, defaultHideOnStartup: hideUserGuideOnStartup };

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
          onRenameLibrary: (libraryId: string, name: string) => handleRenameLibrary(parseInt(libraryId, 10), name),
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
          onImportFinished: reloadAllData,
          isProUser: isPro,
        };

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

  return (
    <Suspense fallback={null}>
      {modalRegistry.map((def) => {
        const isOpen =
          def.id === "userGuide" ? isUserGuideModalOpen
          : def.id === "templateVariables" ? isTemplateVariablesModalOpen
          : openModals.has(def.id);

        if (!isOpen) return null;

        const props = getModalProps(def.id);
        return React.createElement(def.component, { key: def.id, ...props });
      })}
    </Suspense>
  );
}
