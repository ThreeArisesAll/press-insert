/**
 * ModalManager — renders all lazy-loaded modal dialogs
 *
 * Manages the mounting and prop wiring for all application modals.
 * Reads modal state from stores and receives handler props from AppShell.
 * Calls useDesktopSettings and useLibraryRefresh internally since their
 * outputs are exclusively consumed by modals.
 */

import React, { Suspense, useCallback } from "react";
import type { AiEngineConfig } from "./types";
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
import { LicenseManager } from "./components";

// Lazy-loaded modal components
const LazyCreateLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.CreateLibraryModal })),
);
const LazyRenameLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.RenameLibraryModal })),
);
const LazyDeleteLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.DeleteLibraryModal })),
);
const LazyClearLibraryModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.ClearLibraryModal })),
);
const LazyLibraryImportExportWizardModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.LibraryImportExportWizardModal })),
);
const LazySettingsCenterModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.SettingsCenterModal })),
);
const LazyCreateContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.CreateContentModal })),
);
const LazyEditContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.EditContentModal })),
);
const LazyDeleteContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.DeleteContentModal })),
);
const LazyMoveContentModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.MoveContentModal })),
);
const LazyTemplateVariablesModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.TemplateVariablesModal })),
);
const LazyFullTextEditorModal = React.lazy(() =>
  import("./components/modals").then((m) => ({ default: m.FullTextEditorModal })),
);
const LazyUserGuideModal = React.lazy(() =>
  import("./components/modals/UserGuideModal").then((m) => ({ default: m.UserGuideModal })),
);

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
  // Modal Store — open/close state and actions
  // ========================================================================

  const isSettingsCenterOpen = useModalStore((state) => state.isSettingsCenterOpen);
  const closeSettingsCenter = useModalStore((state) => state.closeSettingsCenter);
  const isLicenseManagerOpen = useModalStore((state) => state.isLicenseManagerOpen);
  const closeLicenseManager = useModalStore((state) => state.closeLicenseManager);
  const isCreateContentModalOpen = useModalStore((state) => state.isCreateContentModalOpen);
  const isCreateLibraryModalOpen = useModalStore((state) => state.isCreateLibraryModalOpen);
  const closeCreateLibraryModal = useModalStore((state) => state.closeCreateLibraryModal);
  const isEditContentModalOpen = useModalStore((state) => state.isEditContentModalOpen);
  const isDeleteContentModalOpen = useModalStore((state) => state.isDeleteContentModalOpen);
  const isMoveContentModalOpen = useModalStore((state) => state.isMoveContentModalOpen);
  const isRenameLibraryModalOpen = useModalStore((state) => state.isRenameLibraryModalOpen);
  const closeRenameLibraryModal = useModalStore((state) => state.closeRenameLibraryModal);
  const isDeleteLibraryModalOpen = useModalStore((state) => state.isDeleteLibraryModalOpen);
  const closeDeleteLibraryModal = useModalStore((state) => state.closeDeleteLibraryModal);
  const isClearLibraryModalOpen = useModalStore((state) => state.isClearLibraryModalOpen);
  const closeClearLibraryModal = useModalStore((state) => state.closeClearLibraryModal);
  const isImportExportWizardOpen = useModalStore((state) => state.isImportExportWizardOpen);
  const closeImportExportWizard = useModalStore((state) => state.closeImportExportWizard);
  const isFullTextEditorModalOpen = useModalStore((state) => state.isFullTextEditorModalOpen);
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
  // Render
  // ========================================================================

  return (
    <Suspense fallback={null}>
      {isSettingsCenterOpen && (
        <LazySettingsCenterModal
          isOpen={isSettingsCenterOpen}
          onClose={closeSettingsCenter}
          autoAppendComboSpace={autoAppendComboSpace}
          onToggleAutoAppendComboSpace={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
          launchAtStartupEnabled={launchAtStartupEnabled}
          isLaunchAtStartupAvailable={isLaunchAtStartupAvailable}
          onToggleLaunchAtStartup={handleLaunchAtStartupToggle}
          windowBehavior={windowBehavior}
          onWindowBehaviorChange={handleWindowBehaviorChange}
          pasteHotkeyMode={pasteHotkeyMode}
          onPasteHotkeyModeChange={handlePasteHotkeyModeChange}
          contentItemTooltipEnabled={contentItemTooltipEnabled}
          onToggleContentItemTooltip={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
          soundEnabled={soundEnabled}
          onToggleSoundEnabled={() => setSoundEnabled(!soundEnabled)}
          theme={theme}
          onThemeChange={handleThemeChange}
          onOpenImportExportWizard={openImportExportWizard}
          onOpenUserGuide={handleOpenUserGuide}
          onOpenLicenseManager={openLicenseManager}
          isPro={isPro}
          aiEngineConfig={aiEngineConfig}
          onAiEngineConfigChange={handleAiEngineConfigChange}
          onValidateAiProvider={handleValidateAiProvider}
        />
      )}

      {isLicenseManagerOpen && <LicenseManager onClose={closeLicenseManager} />}

      {isUserGuideModalOpen && (
        <LazyUserGuideModal
          isOpen={isUserGuideModalOpen}
          onClose={handleUserGuideModalClose}
          onCreateLibrary={openSettingsCenter}
          defaultHideOnStartup={hideUserGuideOnStartup}
        />
      )}

      {isCreateLibraryModalOpen && (
        <LazyCreateLibraryModal
          isOpen={isCreateLibraryModalOpen}
          onClose={closeCreateLibraryModal}
          onCreateLibrary={handleCreateLibrary}
          customLibraryCount={customLibraryCount}
          isProUser={isPro}
        />
      )}

      {isRenameLibraryModalOpen && (
        <LazyRenameLibraryModal
          isOpen={isRenameLibraryModalOpen}
          onClose={closeRenameLibraryModal}
          onRenameLibrary={(libraryId, name) => handleRenameLibrary(parseInt(libraryId, 10), name)}
          libraryId={renamingLibraryId?.toString() || ""}
          libraryName={renamingLibraryInfo?.name || ""}
        />
      )}

      {isDeleteLibraryModalOpen && (
        <LazyDeleteLibraryModal
          isOpen={isDeleteLibraryModalOpen}
          onClose={closeDeleteLibraryModal}
          onDeleteLibrary={(libraryId) => handleDeleteLibrary(parseInt(libraryId, 10))}
          libraryId={deletingLibraryId?.toString() || ""}
          libraryName={deletingLibraryInfo?.name || ""}
          isClipboardHistory={deletingLibraryInfo?.library_type === "clipboard"}
          contentCount={contentCountByLibrary.get(deletingLibraryId ?? NaN) ?? 0}
        />
      )}

      {isClearLibraryModalOpen && (
        <LazyClearLibraryModal
          isOpen={isClearLibraryModalOpen}
          onClose={closeClearLibraryModal}
          libraryId={Number(selectedLibraryId)}
          libraryName={libraryById.get(selectedLibraryId ?? NaN)?.name ?? ""}
          contentCount={currentContents.length}
          onSuccess={handleClearLibrarySuccess}
        />
      )}

      {isImportExportWizardOpen && (
        <LazyLibraryImportExportWizardModal
          isOpen={isImportExportWizardOpen}
          onClose={closeImportExportWizard}
          onImportFinished={reloadAllDataAfterImport}
          isProUser={isPro}
        />
      )}

      {isCreateContentModalOpen && <LazyCreateContentModal />}
      {isEditContentModalOpen && <LazyEditContentModal />}
      {isDeleteContentModalOpen && <LazyDeleteContentModal />}
      {isMoveContentModalOpen && <LazyMoveContentModal onMoveContent={handleMoveContents} />}
      {isTemplateVariablesModalOpen && <LazyTemplateVariablesModal />}
      {isFullTextEditorModalOpen && <LazyFullTextEditorModal />}
    </Suspense>
  );
}
