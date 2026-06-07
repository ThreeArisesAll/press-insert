/**
 * ModalManager — renders all lazy-loaded modal dialogs
 *
 * Manages the mounting and prop wiring for all application modals.
 * Reads modal state from stores and receives handler props from AppShell.
 * Uses useDesktopSettings and useLibraryRefresh internally since their
 * outputs are exclusively consumed by modals.
 *
 * Adding a new modal:
 *   1. Create the component file
 *   2. Register it in src/constants/modalRegistry.ts (ModalId + lazy import)
 *   3. If it needs external props, add a case in getModalProps() below
 *   4. If it needs new boolean state, add to useModalStore (open/close methods only)
 */

import React, { Suspense, useCallback } from "react";
import type { AiEngineConfig, LibraryId } from "./types";
import { asLibraryId } from "./types";
import type { AiProviderConfig } from "./types/ai";
import type { AiValidateProviderResult } from "./types/ai";
import type { ThemeMode, WindowBehavior } from "./types";
import {
  useTheme,
  useWindowBehavior,
  useIsPro,
  useAutoAppendComboSpace,
  useContentItemTooltipEnabled,
  useSoundEnabled,
  useUIActions,
  useAppLibraryViewData,
  useModalStore,
  useNotificationStore,
} from "./store";
import { useLibraryStore } from "./store/useLibraryStore";
import { useContentDataStore } from "./store/useContentDataStore";
import { useTemplateVariablesStore } from "./store/useTemplateVariablesStore";
import { useDesktopSettings } from "./hooks/useDesktopSettings";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { modalRegistry } from "./constants/modalRegistry";
import type { ModalId } from "./constants/modalRegistry";

export interface ModalManagerProps {
  handleCreateLibrary: (name: string) => Promise<void>;
  handleRenameLibrary: (libraryId: number, name: string) => Promise<void>;
  handleDeleteLibrary: (libraryId: number) => Promise<void>;
  handleClearLibrarySuccess: () => void;
  handleMoveContents: (contentIds: number[], toLibraryId: number) => Promise<void>;
  aiEngineConfig: AiEngineConfig;
  handleAiEngineConfigChange: (config: AiEngineConfig) => void;
  handleValidateAiProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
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
  aiEngineConfig,
  handleAiEngineConfigChange,
  handleValidateAiProvider,
  handleUserGuideModalClose,
  hideUserGuideOnStartup,
  isUserGuideModalOpen,
  handleOpenUserGuide,
}: ModalManagerProps) {
  // ========================================================================
  // Modal Store — centralized open-modals tracking
  // ========================================================================

  const openModals = useModalStore((state) => state.openModals);
  const closeSettingsCenter = useModalStore((state) => state.closeSettingsCenter);
  const closeLicenseManager = useModalStore((state) => state.closeLicenseManager);
  const closeCreateLibraryModal = useModalStore((state) => state.closeCreateLibraryModal);
  const closeRenameLibraryModal = useModalStore((state) => state.closeRenameLibraryModal);
  const closeDeleteLibraryModal = useModalStore((state) => state.closeDeleteLibraryModal);
  const closeClearLibraryModal = useModalStore((state) => state.closeClearLibraryModal);
  const closeImportExportWizard = useModalStore((state) => state.closeImportExportWizard);
  const openImportExportWizard = useModalStore((state) => state.openImportExportWizard);
  const openLicenseManager = useModalStore((state) => state.openLicenseManager);
  const openSettingsCenter = useModalStore((state) => state.openSettingsCenter);
  const renamingLibraryId = useModalStore((state) => state.renamingLibraryId);
  const deletingLibraryId = useModalStore((state) => state.deletingLibraryId);

  const isTemplateVariablesModalOpen = useTemplateVariablesStore(
    (state) => state.activeDialogMode === "inline" && state.isOpen,
  );

  // ========================================================================
  // Domain data — read from stores for modal props
  // ========================================================================

  const { contentCountByLibrary, currentContents, customLibraryCount, libraryById } = useAppLibraryViewData();
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);

  // ========================================================================
  // UI Preferences — read from stores for SettingsCenterModal
  // ========================================================================

  const theme = useTheme();
  const windowBehavior = useWindowBehavior();
  const isPro = useIsPro();
  const autoAppendComboSpace = useAutoAppendComboSpace();
  const contentItemTooltipEnabled = useContentItemTooltipEnabled();
  const soundEnabled = useSoundEnabled();
  const { setTheme, setWindowBehavior, setAutoAppendComboSpace, setContentItemTooltipEnabled, setSoundEnabled } =
    useUIActions();

  // ========================================================================
  // Desktop settings — exclusively used by SettingsCenterModal
  // ========================================================================

  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const showAppNotice = useCallback(
    (message: string, type: "info" | "error" = "info") => {
      enqueueNotification({ message, type });
    },
    [enqueueNotification],
  );

  const {
    handleLaunchAtStartupToggle,
    handlePasteHotkeyModeChange,
    isLaunchAtStartupAvailable,
    launchAtStartupEnabled,
    pasteHotkeyMode,
  } = useDesktopSettings({ showAppNotice });

  // ========================================================================
  // Library refresh — exclusively used by ImportExportWizard
  // ========================================================================

  const { reloadAllDataAfterImport } = useLibraryRefresh();

  // ========================================================================
  // Derived values
  // ========================================================================

  const renamingLibraryInfo = renamingLibraryId ? (libraryById.get(renamingLibraryId) ?? null) : null;
  const deletingLibraryInfo = deletingLibraryId ? (libraryById.get(deletingLibraryId) ?? null) : null;

  // ========================================================================
  // Handlers for SettingsCenterModal toggle callbacks
  // ========================================================================

  const handleThemeChange = useCallback((newTheme: ThemeMode) => setTheme(newTheme), [setTheme]);
  const handleWindowBehaviorChange = useCallback(
    (newBehavior: WindowBehavior) => setWindowBehavior(newBehavior),
    [setWindowBehavior],
  );

  // ========================================================================
  // Props factory — maps ModalId to its expected component props.
  // Modals that receive no external props (read from stores directly) return
  // an empty object so React.createElement still passes something minimal.
  // ========================================================================

  function getModalProps(id: ModalId): Record<string, any> {
    switch (id) {
      case "settingsCenter":
        return {
          isOpen: true,
          onClose: closeSettingsCenter,
          autoAppendComboSpace,
          onToggleAutoAppendComboSpace: () => setAutoAppendComboSpace(!autoAppendComboSpace),
          launchAtStartupEnabled,
          isLaunchAtStartupAvailable,
          onToggleLaunchAtStartup: handleLaunchAtStartupToggle,
          windowBehavior,
          onWindowBehaviorChange: handleWindowBehaviorChange,
          pasteHotkeyMode,
          onPasteHotkeyModeChange: handlePasteHotkeyModeChange,
          contentItemTooltipEnabled,
          onToggleContentItemTooltip: () => setContentItemTooltipEnabled(!contentItemTooltipEnabled),
          soundEnabled,
          onToggleSoundEnabled: () => setSoundEnabled(!soundEnabled),
          theme,
          onThemeChange: handleThemeChange,
          onOpenImportExportWizard: openImportExportWizard,
          onOpenUserGuide: handleOpenUserGuide,
          onOpenLicenseManager: openLicenseManager,
          isPro,
          aiEngineConfig,
          onAiEngineConfigChange: handleAiEngineConfigChange,
          onValidateAiProvider: handleValidateAiProvider,
        };

      case "licenseManager":
        return { onClose: closeLicenseManager };

      case "userGuide":
        return {
          isOpen: true,
          onClose: handleUserGuideModalClose,
          onCreateLibrary: openSettingsCenter,
          defaultHideOnStartup: hideUserGuideOnStartup,
        };

      case "createLibrary":
        return {
          isOpen: true,
          onClose: closeCreateLibraryModal,
          onCreateLibrary: handleCreateLibrary,
          customLibraryCount,
          isProUser: isPro,
        };

      case "renameLibrary":
        return {
          isOpen: true,
          onClose: closeRenameLibraryModal,
          onRenameLibrary: (libraryId: string, name: string) =>
            handleRenameLibrary(parseInt(libraryId, 10), name),
          libraryId: renamingLibraryId?.toString() || "",
          libraryName: renamingLibraryInfo?.name || "",
        };

      case "deleteLibrary":
        return {
          isOpen: true,
          onClose: closeDeleteLibraryModal,
          onDeleteLibrary: (libraryId: string) => handleDeleteLibrary(asLibraryId(parseInt(libraryId, 10))),
          libraryId: deletingLibraryId?.toString() ?? "",
          libraryName: deletingLibraryInfo?.name ?? "",
          isClipboardHistory: deletingLibraryInfo?.library_type === "clipboard",
          contentCount: deletingLibraryId != null ? (contentCountByLibrary.get(deletingLibraryId) ?? 0) : 0,
        };

      case "clearLibrary":
        return {
          isOpen: true,
          onClose: closeClearLibraryModal,
          libraryId: asLibraryId(Number(selectedLibraryId)),
          libraryName: selectedLibraryId != null ? (libraryById.get(selectedLibraryId)?.name ?? "") : "",
          contentCount: currentContents.length,
          onSuccess: handleClearLibrarySuccess,
        };

      case "importExportWizard":
        return {
          isOpen: true,
          onClose: closeImportExportWizard,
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
          isOpen = openModals.includes(def.id);
        }

        if (!isOpen) return null;

        const props = getModalProps(def.id);
        return React.createElement(def.component, { key: def.id, ...props });
      })}
    </Suspense>
  );
}
