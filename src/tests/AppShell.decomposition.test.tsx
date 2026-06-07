import React from "react";
import { render, screen, waitFor } from "./testUtils";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { useWindowBehaviorSync } from "../hooks/useWindowBehaviorSync";
import { useInsertTimingLog } from "../hooks/useInsertTimingLog";
import { useTauriEventListener } from "../hooks/useTauriEventListener";
import { useNotificationStore, useSelectionStore } from "../store";
import { useEscKeyInterceptor } from "../hooks/useEscKeyInterceptor";
import { useGlobalAppShortcuts } from "../hooks/useGlobalAppShortcuts";
import { useQuickInsertKeyHandler } from "../hooks/useQuickInsertKeyHandler";
import { useModalStore } from "../store/useModalStore";
import { useDesktopSettings } from "../hooks/useDesktopSettings";
import { useLibraryRefresh } from "../hooks/useLibraryRefresh";
import { AppInitializer } from "../AppInitializer";
import { ShortcutLayer } from "../ShortcutLayer";
import { ModalManager } from "../ModalManager";

// ─── Mocks ──────────────────────────────────────────────────────────────────

const mockUseWindowBehaviorSync = vi.fn();
const mockUseInsertTimingLog = vi.fn();
const mockUseTauriEventListener = vi.fn();
const mockUseEscKeyInterceptor = vi.fn();
const mockUseGlobalAppShortcuts = vi.fn();
const mockUseQuickInsertKeyHandler = vi.fn();
const mockUseDesktopSettings = vi.fn();
const mockUseLibraryRefresh = vi.fn();

vi.mock("../hooks/useWindowBehaviorSync", () => ({ useWindowBehaviorSync: () => mockUseWindowBehaviorSync() }));

vi.mock("../hooks/useInsertTimingLog", () => ({ useInsertTimingLog: () => mockUseInsertTimingLog() }));

vi.mock("../hooks/useTauriEventListener", () => ({
  useTauriEventListener: (...args: unknown[]) => mockUseTauriEventListener(...args),
}));

vi.mock("../hooks/useEscKeyInterceptor", () => ({ useEscKeyInterceptor: () => mockUseEscKeyInterceptor() }));

vi.mock("../hooks/useGlobalAppShortcuts", () => ({
  useGlobalAppShortcuts: (...args: unknown[]) => mockUseGlobalAppShortcuts(...args),
}));

vi.mock("../hooks/useQuickInsertKeyHandler", () => ({
  useQuickInsertKeyHandler: (...args: unknown[]) => mockUseQuickInsertKeyHandler(...args),
}));

vi.mock("../hooks/useDesktopSettings", () => ({
  useDesktopSettings: (...args: unknown[]) => mockUseDesktopSettings(...args),
}));

vi.mock("../hooks/useLibraryRefresh", () => ({ useLibraryRefresh: () => mockUseLibraryRefresh() }));

vi.mock("../utils/tauriEnvironment", () => ({ hasTauriEventBridge: () => false, isTauriEnvironment: () => false }));

vi.mock("../utils/directInsertTemplateBridge", () => ({ handleDirectInsertTemplateValuesRequest: vi.fn() }));

vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

vi.mock("../components/LicenseManager", () => ({
  LicenseManager: ({ onClose }: { onClose: () => void }) => <div data-testid="license-manager">License Manager</div>,
}));

vi.mock("../components/modals", () => ({
  CreateLibraryModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="create-library-modal">Create Library</div> : null,
  RenameLibraryModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="rename-library-modal">Rename Library</div> : null,
  DeleteLibraryModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="delete-library-modal">Delete Library</div> : null,
  ClearLibraryModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="clear-library-modal">Clear Library</div> : null,
  LibraryImportExportWizardModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="import-export-modal">Import Export</div> : null,
  SettingsCenterModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="settings-center-modal">Settings Center</div> : null,
  CreateContentModal: () => <div data-testid="create-content-modal">Create Content</div>,
  EditContentModal: () => <div data-testid="edit-content-modal">Edit Content</div>,
  DeleteContentModal: () => <div data-testid="delete-content-modal">Delete Content</div>,
  MoveContentModal: () => <div data-testid="move-content-modal">Move Content</div>,
  TemplateVariablesModal: () => <div data-testid="template-variables-modal">Template Variables</div>,
  FullTextEditorModal: () => <div data-testid="full-text-editor-modal">Full Text Editor</div>,
}));

vi.mock("../components/modals/UserGuideModal", () => ({
  UserGuideModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="user-guide-modal">User Guide</div> : null,
}));

// ─── AppInitializer Tests ───────────────────────────────────────────────────

describe("AppInitializer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDesktopSettings.mockReturnValue({
      handleLaunchAtStartupToggle: vi.fn(),
      handlePasteHotkeyModeChange: vi.fn(),
      isLaunchAtStartupAvailable: false,
      launchAtStartupEnabled: false,
      pasteHotkeyMode: "ctrl-v",
    });
    mockUseLibraryRefresh.mockReturnValue({
      reloadAllDataAfterImport: vi.fn(),
      replaceLibraryContents: vi.fn(),
      syncLibrariesContents: vi.fn(),
    });
  });

  it("renders children", () => {
    const { container } = render(
      <AppInitializer isSearchActive={false}>
        <div data-testid="child">Hello</div>
      </AppInitializer>,
    );
    expect(screen.getByTestId("child")).toBeTruthy();
  });

  it("calls useWindowBehaviorSync", () => {
    render(
      <AppInitializer isSearchActive={false}>
        <div>child</div>
      </AppInitializer>,
    );
    expect(mockUseWindowBehaviorSync).toHaveBeenCalled();
  });

  it("calls useInsertTimingLog", () => {
    render(
      <AppInitializer isSearchActive={false}>
        <div>child</div>
      </AppInitializer>,
    );
    expect(mockUseInsertTimingLog).toHaveBeenCalled();
  });

  it("registers Tauri event listeners for pi://lookup_failed, pi://template_values_requested, pi://insert_success", () => {
    render(
      <AppInitializer isSearchActive={false}>
        <div>child</div>
      </AppInitializer>,
    );
    expect(mockUseTauriEventListener).toHaveBeenCalledTimes(3);
    const eventNames = mockUseTauriEventListener.mock.calls.map((call: unknown[]) => call[0] as string);
    expect(eventNames).toContain("pi://lookup_failed");
    expect(eventNames).toContain("pi://template_values_requested");
    expect(eventNames).toContain("pi://insert_success");
  });

  it("clears content-list selection when isSearchActive becomes true", () => {
    const clearSelection = vi.fn();
    const originalClearSelection = useSelectionStore.getState().clearSelection;
    useSelectionStore.setState({ selectionScope: "content-list", clearSelection });

    const { rerender } = render(
      <AppInitializer isSearchActive={false}>
        <div>child</div>
      </AppInitializer>,
    );

    expect(clearSelection).not.toHaveBeenCalled();

    rerender(
      <AppInitializer isSearchActive={true}>
        <div>child</div>
      </AppInitializer>,
    );

    expect(clearSelection).toHaveBeenCalled();

    // Restore
    useSelectionStore.setState({ clearSelection: originalClearSelection });
  });

  it("clears search-results selection when isSearchActive becomes false", () => {
    const clearSelection = vi.fn();
    const originalClearSelection = useSelectionStore.getState().clearSelection;
    useSelectionStore.setState({ selectionScope: "search-results", clearSelection });

    const { rerender } = render(
      <AppInitializer isSearchActive={true}>
        <div>child</div>
      </AppInitializer>,
    );

    clearSelection.mockClear();

    rerender(
      <AppInitializer isSearchActive={false}>
        <div>child</div>
      </AppInitializer>,
    );

    expect(clearSelection).toHaveBeenCalled();

    // Restore
    useSelectionStore.setState({ clearSelection: originalClearSelection });
  });

  it("does not clear selection when scope matches active view", () => {
    const clearSelection = vi.fn();
    const originalClearSelection = useSelectionStore.getState().clearSelection;
    useSelectionStore.setState({ selectionScope: "search-results", clearSelection });

    render(
      <AppInitializer isSearchActive={true}>
        <div>child</div>
      </AppInitializer>,
    );

    expect(clearSelection).not.toHaveBeenCalled();

    // Restore
    useSelectionStore.setState({ clearSelection: originalClearSelection });
  });
});

// ─── ShortcutLayer Tests ────────────────────────────────────────────────────

describe("ShortcutLayer", () => {
  const defaultProps = {
    isSearchActive: false,
    sortedSearchResults: [],
    currentLibraryContentIds: [],
    onMoveLibraryLeft: vi.fn(),
    onMoveLibraryRight: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDesktopSettings.mockReturnValue({
      handleLaunchAtStartupToggle: vi.fn(),
      handlePasteHotkeyModeChange: vi.fn(),
      isLaunchAtStartupAvailable: false,
      launchAtStartupEnabled: false,
      pasteHotkeyMode: "ctrl-v",
    });
    mockUseLibraryRefresh.mockReturnValue({
      reloadAllDataAfterImport: vi.fn(),
      replaceLibraryContents: vi.fn(),
      syncLibrariesContents: vi.fn(),
    });
  });

  it("renders children", () => {
    render(
      <ShortcutLayer {...defaultProps}>
        <div data-testid="child">Hello</div>
      </ShortcutLayer>,
    );
    expect(screen.getByTestId("child")).toBeTruthy();
  });

  it("calls useEscKeyInterceptor", () => {
    render(
      <ShortcutLayer {...defaultProps}>
        <div>child</div>
      </ShortcutLayer>,
    );
    expect(mockUseEscKeyInterceptor).toHaveBeenCalled();
  });

  it("calls useGlobalAppShortcuts with correct props", () => {
    render(
      <ShortcutLayer {...defaultProps}>
        <div>child</div>
      </ShortcutLayer>,
    );
    expect(mockUseGlobalAppShortcuts).toHaveBeenCalledTimes(1);
    const callArgs = mockUseGlobalAppShortcuts.mock.calls[0][0];
    expect(callArgs.isSearchActive).toBe(false);
    expect(callArgs.sortedSearchResults).toEqual([]);
    expect(callArgs.currentLibraryContentIds).toEqual([]);
    expect(callArgs.onMoveLibraryLeft).toBe(defaultProps.onMoveLibraryLeft);
    expect(callArgs.onMoveLibraryRight).toBe(defaultProps.onMoveLibraryRight);
  });

  it("passes isSearchActive=true to useGlobalAppShortcuts", () => {
    render(
      <ShortcutLayer {...defaultProps} isSearchActive={true}>
        <div>child</div>
      </ShortcutLayer>,
    );
    const callArgs = mockUseGlobalAppShortcuts.mock.calls[0][0];
    expect(callArgs.isSearchActive).toBe(true);
  });

  it("calls useQuickInsertKeyHandler with onInserted and onError callbacks", () => {
    render(
      <ShortcutLayer {...defaultProps}>
        <div>child</div>
      </ShortcutLayer>,
    );
    expect(mockUseQuickInsertKeyHandler).toHaveBeenCalledTimes(1);
    const callArgs = mockUseQuickInsertKeyHandler.mock.calls[0][0];
    expect(typeof callArgs.onInserted).toBe("function");
    expect(typeof callArgs.onError).toBe("function");
  });

  it("reads modal store state for useGlobalAppShortcuts", () => {
    render(
      <ShortcutLayer {...defaultProps}>
        <div>child</div>
      </ShortcutLayer>,
    );
    const callArgs = mockUseGlobalAppShortcuts.mock.calls[0][0];
    // These are read from useModalStore inside ShortcutLayer
    expect(callArgs).toHaveProperty("isLicenseManagerOpen");
    expect(callArgs).toHaveProperty("openCreateLibraryModal");
    expect(callArgs).toHaveProperty("openCreateContentModal");
    expect(callArgs).toHaveProperty("closeLicenseManager");
  });
});

// ─── ModalManager Tests ─────────────────────────────────────────────────────

describe("ModalManager", () => {
  const defaultProps = {
    handleCreateLibrary: vi.fn(),
    handleRenameLibrary: vi.fn(),
    handleDeleteLibrary: vi.fn(),
    handleClearLibrarySuccess: vi.fn(),
    handleMoveContents: vi.fn(),
    aiEngineConfig: { providers: [], active_provider_id: null },
    handleAiEngineConfigChange: vi.fn(),
    handleValidateAiProvider: vi.fn(),
    handleUserGuideModalClose: vi.fn(),
    hideUserGuideOnStartup: false,
    isUserGuideModalOpen: false,
    handleOpenUserGuide: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDesktopSettings.mockReturnValue({
      handleLaunchAtStartupToggle: vi.fn(),
      handlePasteHotkeyModeChange: vi.fn(),
      isLaunchAtStartupAvailable: false,
      launchAtStartupEnabled: false,
      pasteHotkeyMode: "ctrl-v",
    });
    mockUseLibraryRefresh.mockReturnValue({
      reloadAllDataAfterImport: vi.fn(),
      replaceLibraryContents: vi.fn(),
      syncLibrariesContents: vi.fn(),
    });
  });

  it("calls useDesktopSettings internally", () => {
    render(<ModalManager {...defaultProps} />);
    expect(mockUseDesktopSettings).toHaveBeenCalledTimes(1);
  });

  it("calls useLibraryRefresh internally", () => {
    render(<ModalManager {...defaultProps} />);
    expect(mockUseLibraryRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not render any modal when all are closed", () => {
    render(<ModalManager {...defaultProps} />);
    expect(screen.queryByTestId("settings-center-modal")).toBeNull();
    expect(screen.queryByTestId("create-library-modal")).toBeNull();
    expect(screen.queryByTestId("user-guide-modal")).toBeNull();
  });

  it("renders SettingsCenterModal when isSettingsCenterOpen is true", async () => {
    useModalStore.setState({ isSettingsCenterOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("settings-center-modal")).toBeTruthy());
    useModalStore.setState({ isSettingsCenterOpen: false });
  });

  it("renders CreateLibraryModal when isCreateLibraryModalOpen is true", async () => {
    useModalStore.setState({ isCreateLibraryModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("create-library-modal")).toBeTruthy());
    useModalStore.setState({ isCreateLibraryModalOpen: false });
  });

  it("renders LicenseManager when isLicenseManagerOpen is true", async () => {
    useModalStore.setState({ isLicenseManagerOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("license-manager")).toBeTruthy());
    useModalStore.setState({ isLicenseManagerOpen: false });
  });

  it("renders UserGuideModal when isUserGuideModalOpen prop is true", async () => {
    render(<ModalManager {...defaultProps} isUserGuideModalOpen={true} />);
    await waitFor(() => expect(screen.getByTestId("user-guide-modal")).toBeTruthy());
  });

  it("renders CreateContentModal when isCreateContentModalOpen is true", async () => {
    useModalStore.setState({ isCreateContentModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("create-content-modal")).toBeTruthy());
    useModalStore.setState({ isCreateContentModalOpen: false });
  });

  it("renders EditContentModal when isEditContentModalOpen is true", async () => {
    useModalStore.setState({ isEditContentModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("edit-content-modal")).toBeTruthy());
    useModalStore.setState({ isEditContentModalOpen: false });
  });

  it("renders DeleteContentModal when isDeleteContentModalOpen is true", async () => {
    useModalStore.setState({ isDeleteContentModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("delete-content-modal")).toBeTruthy());
    useModalStore.setState({ isDeleteContentModalOpen: false });
  });

  it("renders MoveContentModal when isMoveContentModalOpen is true", async () => {
    useModalStore.setState({ isMoveContentModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("move-content-modal")).toBeTruthy());
    useModalStore.setState({ isMoveContentModalOpen: false });
  });

  it("renders FullTextEditorModal when isFullTextEditorModalOpen is true", async () => {
    useModalStore.setState({ isFullTextEditorModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("full-text-editor-modal")).toBeTruthy());
    useModalStore.setState({ isFullTextEditorModalOpen: false });
  });

  it("renders ImportExportWizardModal when isImportExportWizardOpen is true", async () => {
    useModalStore.setState({ isImportExportWizardOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("import-export-modal")).toBeTruthy());
    useModalStore.setState({ isImportExportWizardOpen: false });
  });

  it("renders RenameLibraryModal when isRenameLibraryModalOpen is true", async () => {
    useModalStore.setState({ isRenameLibraryModalOpen: true, renamingLibraryId: 1 });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("rename-library-modal")).toBeTruthy());
    useModalStore.setState({ isRenameLibraryModalOpen: false, renamingLibraryId: null });
  });

  it("renders DeleteLibraryModal when isDeleteLibraryModalOpen is true", async () => {
    useModalStore.setState({ isDeleteLibraryModalOpen: true, deletingLibraryId: 1 });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("delete-library-modal")).toBeTruthy());
    useModalStore.setState({ isDeleteLibraryModalOpen: false, deletingLibraryId: null });
  });

  it("renders ClearLibraryModal when isClearLibraryModalOpen is true", async () => {
    useModalStore.setState({ isClearLibraryModalOpen: true });
    render(<ModalManager {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("clear-library-modal")).toBeTruthy());
    useModalStore.setState({ isClearLibraryModalOpen: false });
  });
});
