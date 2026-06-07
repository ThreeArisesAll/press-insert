import React, { useCallback, useEffect, useMemo } from "react";
import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api";
import {asLibraryId, asContentId, Content} from "../types";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { useModalStore } from "../store/useModalStore";
import { useComboStore } from "../store/useComboStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLicenseStore } from "../store/useLicenseStore";
import { clearContentSelectionInStores } from "../store/selectedContentSync";
import { useGlobalKeydown } from "../hooks/useGlobalKeydown";
import { sortContentsForDisplay } from "../utils/contentReorder";
import { NavBar } from "../components/NavBar";
import { LibraryList } from "../components/LibraryList";
import { SearchResultsList } from "../components/SearchResultsList";
import { LicenseManager } from "../components";
import { SettingsCenterModal } from "../components/modals";
import { CreateContentButton } from "../components/CreateContentButton";
import { createLibrary } from "./helpers/contentFactory";
import App from "../App";
import type { AiEngineConfig } from "../types/ai";

const aiEngineConfig: AiEngineConfig = {
  version: 1,
  providers: [],
  bindings: {
    translation: { instance_id: null },
    writing_improve: { instance_id: null },
    prompt_optimize: { instance_id: null },
    tiktok_script: { instance_id: null },
    x_post: { instance_id: null },
  },
  function_params: {
    translation: { target_languages_priority: ["en", "zh-CN", "ja"], system_prompt_override: null },
    writing_improve: { tone: "friendly", system_prompt_override: null },
    prompt_optimize: { output_format: "structured", system_prompt_override: null },
    tiktok_script: { duration: "30s", tone: "engaging", system_prompt_override: null },
    x_post: { tone: "engaging", max_length: "280", system_prompt_override: null },
  },
  custom_functions: [],
};

let globalKeydownHandler: ((event: KeyboardEvent) => void) | null = null;
let capturedLibraryListProps: Record<string, unknown> | null = null;
let capturedSearchResultsListProps: {
  results: Array<Record<string, unknown>>;
  sortMode?: string;
  onSelectResult?: (content: Record<string, unknown>, options?: { ctrlKey?: boolean }) => void;
} | null = null;
const mockUseContentSearch = vi.fn();

// Use vi.hoisted to create a ref that the vi.mock factory can reference.
// The actual MockAppShell component is assigned later (after imports resolve).
const { mockAppShellRef } = vi.hoisted(() => ({ mockAppShellRef: { current: null as React.ComponentType | null } }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../hooks/useGlobalKeydown", () => ({
  useGlobalKeydown: (handler: (event: KeyboardEvent) => void) => {
    globalKeydownHandler = handler;
  },
  stopGlobalKeydownDispatch: vi.fn(),
}));

vi.mock("../hooks/useQuickInsert", () => ({ useQuickInsert: () => ({}) }));

vi.mock("../hooks/useComboInsert", () => ({ useComboInsert: () => ({}) }));

vi.mock("../hooks/useAppInitialization", () => ({ useAppInitialization: () => {} }));

vi.mock("../hooks/useDataLoader", () => ({ useDataLoader: () => ({ isLoading: false, error: null }) }));

vi.mock("../hooks/useWindowBehaviorSync", () => ({ useWindowBehaviorSync: () => {} }));

vi.mock("../hooks/useQuickInsertKeyHandler", () => ({ useQuickInsertKeyHandler: () => {} }));

vi.mock("../hooks/useContentSearch", () => ({
  useContentSearch: (...args: unknown[]) => mockUseContentSearch(...args),
}));

vi.mock("../hooks/useUserGuidePreference", () => ({
  useUserGuidePreference: () => ({
    hideUserGuideOnStartup: false,
    handleUserGuideModalClose: () => {},
    handleOpenUserGuide: () => {},
    isUserGuideModalOpen: false,
  }),
}));

vi.mock("../hooks/useAiEngineConfig", () => ({
  useAiEngineConfig: () => ({
    aiEngineConfig: {
      version: 1,
      providers: [],
      bindings: {
        translation: { instance_id: null },
        writing_improve: { instance_id: null },
        prompt_optimize: { instance_id: null },
        tiktok_script: { instance_id: null },
        x_post: { instance_id: null },
      },
      function_params: {
        translation: { target_languages_priority: ["en"], system_prompt_override: null },
        writing_improve: { tone: "friendly", system_prompt_override: null },
        prompt_optimize: { output_format: "structured", system_prompt_override: null },
        tiktok_script: { duration: "30s", tone: "engaging", system_prompt_override: null },
        x_post: { tone: "engaging", max_length: "280", system_prompt_override: null },
      },
      custom_functions: [],
    },
    handleAiEngineConfigChange: () => {},
    handleValidateAiProvider: () => {},
  }),
}));

vi.mock("../hooks/useInsertTimingLog", () => ({ useInsertTimingLog: () => {} }));

vi.mock("../hooks/useDesktopSettings", () => ({
  useDesktopSettings: () => ({
    handleLaunchAtStartupToggle: () => {},
    handlePasteHotkeyModeChange: () => {},
    isLaunchAtStartupAvailable: false,
    launchAtStartupEnabled: false,
    pasteHotkeyMode: "ctrl-v",
  }),
}));

vi.mock("../hooks/useLibraryRefresh", () => ({
  useLibraryRefresh: () => ({
    reloadAllDataAfterImport: () => Promise.resolve(),
    replaceLibraryContents: () => {},
    syncLibrariesContents: () => Promise.resolve(),
  }),
}));

// Mock AppShell with a lightweight wrapper that delegates to mockAppShellRef.current.
// The actual MockAppShell is defined after all imports so it can use imported modules.
// This avoids persist-store hook subscriptions which cause infinite re-render loops
// with fake timers, and implements keyboard handling directly instead of calling the
// real hooks (since the real hooks are tested in their own test files).
vi.mock("../AppShell", () => {
  const React = require("react");
  return {
    AppShell: (props: any) => {
      if (!mockAppShellRef.current) return null;
      return React.createElement(mockAppShellRef.current, props);
    },
  };
});

vi.mock("../api", () => ({
  createLibrary: vi.fn(),
  getAiEngineConfig: vi.fn(async () => ({
    version: 1,
    providers: [],
    bindings: {
      translation: { instance_id: null },
      writing_improve: { instance_id: null },
      prompt_optimize: { instance_id: null },
      tiktok_script: { instance_id: null },
      x_post: { instance_id: null },
    },
    function_params: {
      translation: { target_languages_priority: ["en", "zh-CN", "ja"], system_prompt_override: null },
      writing_improve: { tone: "friendly", system_prompt_override: null },
      prompt_optimize: { output_format: "structured", system_prompt_override: null },
      tiktok_script: { duration: "30s", tone: "engaging", system_prompt_override: null },
      x_post: { tone: "engaging", max_length: "280", system_prompt_override: null },
    },
    custom_functions: [],
  })),
  getAutostartEnabled: vi.fn(async () => false),
  getContentsBulk: vi.fn(async () => []),
  setAiEngineConfig: vi.fn(async () => undefined),
  setAutostartEnabled: vi.fn(async (enabled: boolean) => enabled),
  setSetting: vi.fn(),
  updateLibrary: vi.fn(),
  deleteLibrary: vi.fn(),
  updateContentsPositions: vi.fn(),
  validateAiProvider: vi.fn(async () => ({ ok: true, latency_ms: 100, error: null })),
}));

vi.mock("../components/NavBar", () => ({
  NavBar: ({ onOpenSettings }: { onOpenSettings: () => void }) => (
    <div>
      <button type="button" onClick={onOpenSettings} aria-label="Open Settings Center">
        Open Settings Center
      </button>
    </div>
  ),
}));

vi.mock("../components/LibraryList", () => ({
  LibraryList: (props: Record<string, unknown>) => {
    capturedLibraryListProps = props;
    return <div data-testid="library-list" />;
  },
}));

vi.mock("../components/EmptyState", () => ({ EmptyState: () => null }));

vi.mock("../components/LoadingState", () => ({ LoadingState: () => <div>Loading</div> }));

vi.mock("../components/ContentList", () => ({ ContentList: () => null }));

vi.mock("../components/SearchResultsList", () => ({
  SearchResultsList: ({
    results,
    sortMode,
    onSelectResult,
  }: {
    results: Array<Record<string, unknown>>;
    sortMode?: string;
    onSelectResult: (content: Record<string, unknown>, options?: { ctrlKey?: boolean }) => void;
  }) => {
    capturedSearchResultsListProps = { results, sortMode, onSelectResult };
    return results.length > 0 ?
        <button
          type="button"
          aria-label="Mock Select Search Result"
          onClick={() => onSelectResult(results[0], { ctrlKey: false })}
        >
          Mock Select Search Result
        </button>
      : null;
  },
}));

vi.mock("../components/UserGuideModal", () => ({ UserGuideModal: () => null }));

vi.mock("../components/Tooltip", () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

vi.mock("../components/modals", () => ({
  CreateLibraryModal: () => null,
  RenameLibraryModal: () => null,
  DeleteLibraryModal: () => null,
  ClearLibraryModal: () => null,
  LibraryImportExportWizardModal: () => null,
  SettingsCenterModal: ({
    isOpen,
    onOpenLicenseManager,
    onToggleLaunchAtStartup,
    launchAtStartupEnabled,
  }: {
    isOpen: boolean;
    onOpenLicenseManager: () => void;
    onToggleLaunchAtStartup: () => void;
    launchAtStartupEnabled: boolean;
  }) =>
    isOpen ?
      <div>
        <button type="button" onClick={onOpenLicenseManager} aria-label="Open License Manager">
          Open License Manager
        </button>
        <button type="button" onClick={onToggleLaunchAtStartup} aria-label="Toggle Launch at Startup">
          Toggle Launch at Startup
        </button>
        <span data-testid="launch-at-startup-state">{String(Boolean(launchAtStartupEnabled))}</span>
      </div>
    : null,
  CreateContentModal: () => null,
  EditContentModal: () => null,
  DeleteContentModal: () => null,
  MoveContentModal: () => null,
  TemplateVariablesModal: () => null,
  FullTextEditorModal: () => null,
}));

vi.mock("../components/InputIndicator", () => ({ InputIndicator: () => null }));

vi.mock("../components/ComboIndicator", () => ({ ComboIndicator: () => null }));

vi.mock("../components", () => ({
  ContentList: () => null,
  LicenseManager: () => <div data-testid="license-manager">License Manager</div>,
  NotificationCenter: () => null,
  Plus: () => <span>+</span>,
}));

vi.mock("../components/CreateContentButton", () => ({
  CreateContentButton: ({ isVisible }: { isVisible: boolean }) =>
    isVisible ?
      <button type="button" className="z-20" aria-label="Create Content">
        Create Content
      </button>
    : null,
}));

vi.mock("../components/SearchPanel", () => ({ SearchPanel: () => null }));

vi.mock("../components/ContentList/SortModeSelector", () => ({ SortModeSelector: () => null }));

vi.mock("../components/ContentList/SortDirectionToggle", () => ({ SortDirectionToggle: () => null }));

vi.mock("../components/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ---------------------------------------------------------------------------
// MockAppShell — defined after all imports so it can reference them directly.
// Reads persist stores via getState() to avoid re-render loops with fake timers.
// Implements keyboard handling directly instead of calling the real hooks.
// ---------------------------------------------------------------------------

function orderLibrariesForDisplay(libraries: Array<{ id: number; library_type: string; position: number }>) {
  const clipboardLibraries = libraries.filter((l) => l.library_type === "clipboard");
  const customLibraries = libraries
    .filter((l) => l.library_type !== "clipboard")
    .sort((a, b) => a.position - b.position);
  return [...clipboardLibraries, ...customLibraries];
}

function MockAppShell() {
  // Non-persist stores via hooks (safe with fake timers)
  const isLicenseManagerOpen = useModalStore((s) => s.isLicenseManagerOpen);
  const isSettingsCenterOpen = useModalStore((s) => s.isSettingsCenterOpen);
  const openSettingsCenter = useModalStore((s) => s.openSettingsCenter);
  const closeSettingsCenter = useModalStore((s) => s.closeSettingsCenter);
  const openLicenseManager = useModalStore((s) => s.openLicenseManager);
  const closeLicenseManager = useModalStore((s) => s.closeLicenseManager);
  const openCreateLibraryModal = useModalStore((s) => s.openCreateLibraryModal);
  const openCreateContentModal = useModalStore((s) => s.openCreateContentModal);
  const selectionScope = useSelectionStore((s) => s.selectionScope);
  const clearOrderedSelection = useSelectionStore((s) => s.clearSelection);

  // Persist stores via getState() to avoid re-render loops
  const libraries = useLibraryStore.getState().libraries;
  const selectedLibraryId = useLibraryStore.getState().selectedLibraryId;
  const setSelectedLibraryId = useLibraryStore.getState().setSelectedLibraryId;
  const contentSortMode = useUiPreferencesStore.getState().contentSortMode;
  const contentSortDirection = useUiPreferencesStore.getState().contentSortDirection;

  // Search state from mocked useContentSearch
  const searchState = mockUseContentSearch();
  const isSearchActive = searchState.isSearchActive;
  const searchResults = searchState.searchResults;
  const searchResultsSortMode = searchState.searchResultsSortMode;

  // Sort search results
  const sortedSearchResults = useMemo(() => {
    if (!isSearchActive) return [];
    return sortContentsForDisplay(searchResults, contentSortMode, contentSortDirection);
  }, [searchResults, contentSortMode, contentSortDirection, isSearchActive]);

  // Selection scope sync (mirrors AppShell logic)
  useEffect(() => {
    if (isSearchActive) {
      if (selectionScope === "content-list") {
        clearOrderedSelection();
      }
      return;
    }
    if (selectionScope === "search-results") {
      clearOrderedSelection();
    }
  }, [clearOrderedSelection, isSearchActive, selectionScope]);

  // Keyboard handling
  const handleGlobalKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isLicenseManagerOpen) {
          closeLicenseManager();
          event.preventDefault();
          return;
        }
        if (useModalStore.getState().isAnyModalOpen()) {
          return;
        }
        const currentSelectedContentId = useContentDataStore.getState().selectedContentId;
        if (currentSelectedContentId !== null) {
          clearContentSelectionInStores();
          event.preventDefault();
          return;
        }
        return;
      }

      if (useModalStore.getState().isAnyModalOpen()) return;

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (event.metaKey || event.ctrlKey) return;

        event.preventDefault();

        const libraryState = useLibraryStore.getState();
        const stateLibraries = orderLibrariesForDisplay(libraryState.libraries);
        const currentSelectedId = libraryState.selectedLibraryId;

        if (stateLibraries.length === 0) return;

        const currentIndex = stateLibraries.findIndex((lib) => lib.id === currentSelectedId);
        const newIndex =
          currentIndex === -1 ?
            event.key === "ArrowRight" ?
              0
            : stateLibraries.length - 1
          : event.key === "ArrowRight" ? (currentIndex + 1) % stateLibraries.length
          : (currentIndex - 1 + stateLibraries.length) % stateLibraries.length;

        const nextLibraryId = stateLibraries[newIndex].id;
        libraryState.setSelectedLibraryId(asLibraryId(nextLibraryId));
        clearContentSelectionInStores();
      }
    },
    [isLicenseManagerOpen, closeLicenseManager],
  );

  // Register with the mocked useGlobalKeydown
  useGlobalKeydown(handleGlobalKeyDown);

  const libraryListData = useMemo(() => {
    const clipboardLibs = libraries.filter((l: any) => l.library_type === "clipboard");
    const customLibs = libraries
      .filter((l: any) => l.library_type !== "clipboard")
      .sort((a: any, b: any) => a.position - b.position);
    return [...clipboardLibs, ...customLibs].map((l: any) => ({
      id: l.id.toString(),
      name: l.name,
      contentCount: 0,
      isClipboardHistory: l.library_type === "clipboard",
    }));
  }, [libraries]);

  const handleSelectLibrary = (libraryId: string) => {
    setSelectedLibraryId(asLibraryId(parseInt(libraryId, 10)));
  };

  return (
    <div>
      <NavBar
        theme="light"
        windowBehavior="normal"
        autoAppendComboSpace={false}
        contentItemTooltipEnabled={false}
        soundEnabled={true}
        isPro={false}
        onThemeChange={() => {}}
        onWindowBehaviorChange={() => {}}
        onToggleAutoAppendComboSpace={() => {}}
        onToggleContentItemTooltip={() => {}}
        onToggleSoundEnabled={() => {}}
        onUserGuideClick={() => {}}
        onLicenseClick={openLicenseManager}
        onOpenSettings={openSettingsCenter} />
      <LibraryList
        libraries={libraryListData}
        selectedLibraryId={selectedLibraryId?.toString() ?? ""}
        onSelectLibrary={handleSelectLibrary}
        onCreateLibrary={openCreateLibraryModal}
        onLibraryContextMenu={() => {}}
        onRenameLibrary={() => {}}
        onDeleteLibrary={() => {}}
        onClearLibrary={() => {}}
        onMoveLibraryLeft={() => {}}
        onMoveLibraryRight={() => {}}
        onMoveToLibrary={() => {}}
      />
      <div data-testid="content-list-area" className="z-0">
        {isSearchActive && (
          <SearchResultsList
            results={sortedSearchResults}
            selectedContentId={null}
            height={400}
            showContentItemTooltip={false}
            aiEngineConfig={aiEngineConfig}
            sortMode={searchResultsSortMode}
            onSelectResult={() => {}} />
        )}
      </div>
      <CreateContentButton isVisible={selectedLibraryId !== null} onCreateContent={openCreateContentModal} />
      {isSettingsCenterOpen && (
        <SettingsCenterModal
          isOpen={true}
          onClose={closeSettingsCenter}
          autoAppendComboSpace={false}
          onToggleAutoAppendComboSpace={() => {}}
          launchAtStartupEnabled={false}
          isLaunchAtStartupAvailable={false}
          onToggleLaunchAtStartup={() => {}}
          windowBehavior="normal"
          onWindowBehaviorChange={() => {}}
          pasteHotkeyMode="ctrl-v"
          onPasteHotkeyModeChange={() => {}}
          contentItemTooltipEnabled={false}
          onToggleContentItemTooltip={() => {}}
          soundEnabled={true}
          onToggleSoundEnabled={() => {}}
          theme="light"
          onThemeChange={() => {}}
          onOpenImportExportWizard={() => {}}
          onOpenUserGuide={() => {}}
          onOpenLicenseManager={openLicenseManager}
          isPro={false}
          aiEngineConfig={aiEngineConfig}
          onAiEngineConfigChange={() => {}}
          onValidateAiProvider={() => Promise.resolve({ ok: true, latency_ms: null, error: null })} />
      )}
      {isLicenseManagerOpen && <LicenseManager onClose={closeLicenseManager} />}
    </div>
  );
}

// Wire up the mock ref so the vi.mock("../AppShell") wrapper delegates here
mockAppShellRef.current = MockAppShell;

// App-level coverage lives here. These tests verify wiring decisions such as
// which search mode and callbacks are passed down after hook computation.
describe("App Escape handling", () => {
  function createDeferred<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    globalKeydownHandler = null;
    capturedLibraryListProps = null;
    capturedSearchResultsListProps = null;
    useSelectionStore.getState().clearSelection();
    mockUseContentSearch.mockReturnValue({
      availableSearchTags: [],
      handleClearSearchTags: () => {},
      handleToggleSearchTag: () => {},
      isSearchActive: false,
      searchContentTypes: [],
      searchMatchRapidId: true,
      searchQuery: "",
      searchResults: [],
      searchResultsSortMode: "global-search-recent",
      searchScope: "global",
      selectedSearchTags: [],
      setSearchContentTypes: () => {},
      setSearchMatchRapidId: () => {},
      setSearchQuery: () => {},
      setSearchScope: () => {},
    });

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi
        .fn()
        .mockImplementation(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    });

    localStorage.setItem("press-insert-user-guide-hide-on-startup", "true");
    localStorage.removeItem("press-insert-welcome-seen");

    act(() => {
      useModalStore.setState({
        openModals: [],
        externalDialogOpenCount: 0,
        isSettingsCenterOpen: false,
        isUserGuideModalOpen: false,
        isLicenseManagerOpen: false,
        isCreateContentModalOpen: false,
        isEditContentModalOpen: false,
        isDeleteContentModalOpen: false,
        isMoveContentModalOpen: false,
        editingContentId: null,
        deletingContentId: null,
        deletingContentIds: [],
        movingContentId: null,
        movingContentIds: [],
        isCreateLibraryModalOpen: false,
        isRenameLibraryModalOpen: false,
        isDeleteLibraryModalOpen: false,
        isImportExportWizardOpen: false,
        renamingLibraryId: null,
        deletingLibraryId: null,
      });
      useUiPreferencesStore.setState({ theme: "light", windowBehavior: "always-on-top", autoAppendComboSpace: true });
      useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
      useInputModeStore.setState({ inputMode: "normal", inputBuffer: "" });
      useLicenseStore.setState({ license: null });
      useComboStore.setState({ selectedIds: [] });
      useContentDataStore.setState({ contents: [], selectedContentId: null });
      useContentUiStore.setState({
        hoveredContentId: null,
        moveState: { isLoading: false, errorMessage: null },
        lastAddedContentId: null,
      });
    });
  });

  afterEach(() => {
    if (vi.isFakeTimers()) {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it("closes License Manager on Escape even when modal store is open", async () => {
    await act(async () => {
      render(<App />);
    });

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    fireEvent.click(screen.getByRole("button", { name: "Open Settings Center" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open License Manager" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Open License Manager" }));

    expect(screen.getByTestId("license-manager")).toBeInTheDocument();

    await waitFor(() => {
      expect(useModalStore.getState().isAnyModalOpen()).toBe(true);
    });

    expect(globalKeydownHandler).not.toBeNull();

    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

    act(() => {
      globalKeydownHandler?.(escEvent);
    });

    expect(escEvent.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(screen.queryByTestId("license-manager")).toBeNull();
    });
  });

  it("disables right-click context menu in Tauri main window", () => {
    const tauriWindow = window as unknown as Record<string, unknown>;
    tauriWindow.__TAURI__ = {};

    try {
      const { unmount } = render(<App />);

      const contextMenuEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      window.dispatchEvent(contextMenuEvent);
      expect(contextMenuEvent.defaultPrevented).toBe(true);

      unmount();

      const eventAfterUnmount = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      window.dispatchEvent(eventAfterUnmount);
      expect(eventAfterUnmount.defaultPrevented).toBe(false);
    } finally {
      delete tauriWindow.__TAURI__;
    }
  });

  it("handles left/right library navigation with one-step movement and wrap-around", () => {
    act(() => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 }),
          createLibrary({ id: asLibraryId(2), name: "Library 2", position: 1, created_at: 2, updated_at: 2 }),
          createLibrary({ id: asLibraryId(3), name: "Library 3", position: 2, created_at: 3, updated_at: 3 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const rightEvent = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(rightEvent);
    });
    expect(rightEvent.defaultPrevented).toBe(true);
    expect(useLibraryStore.getState().selectedLibraryId).toBe(2);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(leftEvent);
    });
    expect(useLibraryStore.getState().selectedLibraryId).toBe(1);

    const wrapLeftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(wrapLeftEvent);
    });
    expect(useLibraryStore.getState().selectedLibraryId).toBe(3);
  });

  it("falls back to first/last library when selection is missing", () => {
    act(() => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 }),
          createLibrary({ id: asLibraryId(2), name: "Library 2", position: 1, created_at: 2, updated_at: 2 }),
        ],
        selectedLibraryId: null,
      });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const rightEvent = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(rightEvent);
    });
    expect(useLibraryStore.getState().selectedLibraryId).toBe(1);

    act(() => {
      useLibraryStore.setState({ selectedLibraryId: null });
    });

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(leftEvent);
    });
    expect(useLibraryStore.getState().selectedLibraryId).toBe(2);
  });

  it("keeps left/right navigation aligned with visual order when clipboard is not first in store array", () => {
    act(() => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(2), name: "Work", position: 1, created_at: 2, updated_at: 2 }),
          createLibrary({
            id: asLibraryId(1),
            name: "Clipboard History",
            library_type: "clipboard",
            position: 0,
            created_at: 1,
            updated_at: 1,
          }),
          createLibrary({ id: asLibraryId(3), name: "Personal", position: 2, created_at: 3, updated_at: 3 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      useContentDataStore.setState({ selectedContentId: asContentId(99) });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const rightEvent = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(rightEvent);
    });

    expect(useLibraryStore.getState().selectedLibraryId).toBe(2);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();

    act(() => {
      useLibraryStore.setState({ selectedLibraryId: asLibraryId(1) });
    });

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(leftEvent);
    });

    expect(useLibraryStore.getState().selectedLibraryId).toBe(3);
  });

  it("keeps floating Create Content button above content-list overlays via isolated stacking context", () => {
    act(() => {
      useLibraryStore.setState({
        libraries: [createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 })],
        selectedLibraryId: asLibraryId(1),
      });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const contentListArea = screen.getByTestId("content-list-area");
    const createContentButton = screen.getByRole("button", { name: "Create Content" });

    expect(contentListArea.className).toContain("z-0");
    expect(createContentButton.className).toContain("z-20");
  });

  it("passes search results and selection callback into SearchResultsList", async () => {
    const searchResult = {
      id: asContentId(77),
      rapid_id: asContentId(77),
      library_id: asLibraryId(2),
      content_type: "text",
      text_value: "Search hit",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      tags: [],
      is_starred: false,
      position: 0,
      created_at: 1,
      updated_at: 1,
    };

    mockUseContentSearch.mockReturnValue({
      availableSearchTags: [],
      handleClearSearchTags: () => {},
      handleToggleSearchTag: () => {},
      isSearchActive: true,
      searchContentTypes: [],
      searchMatchRapidId: true,
      searchQuery: "search",
      searchResults: [searchResult],
      searchResultsSortMode: "global-search-recent",
      searchScope: "global",
      selectedSearchTags: [],
      setSearchContentTypes: () => {},
      setSearchMatchRapidId: () => {},
      setSearchQuery: () => {},
      setSearchScope: () => {},
    });

    act(() => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 }),
          createLibrary({ id: asLibraryId(2), name: "Library 2", position: 1, created_at: 2, updated_at: 2 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      useContentDataStore.setState({ selectedContentId: null });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    await screen.findByRole("button", { name: "Mock Select Search Result" });

    expect(capturedSearchResultsListProps?.results).toEqual([searchResult]);
    expect(typeof capturedSearchResultsListProps?.onSelectResult).toBe("function");
  });

  it("passes current-library-manual sort mode to SearchResultsList for current-scope searches", () => {
    const searchResult = {
      id: asContentId(91),
      rapid_id: asContentId(91),
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Current search result",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      tags: [],
      is_starred: false,
      position: 0,
      created_at: 1,
      updated_at: 10,
    };

    mockUseContentSearch.mockReturnValue({
      availableSearchTags: [],
      handleClearSearchTags: () => {},
      handleToggleSearchTag: () => {},
      isSearchActive: true,
      searchContentTypes: [],
      searchMatchRapidId: true,
      searchQuery: "current",
      searchResults: [searchResult],
      searchResultsSortMode: "current-library-manual",
      searchScope: "current",
      selectedSearchTags: [],
      setSearchContentTypes: () => {},
      setSearchMatchRapidId: () => {},
      setSearchQuery: () => {},
      setSearchScope: () => {},
    });

    act(() => {
      useLibraryStore.setState({
        libraries: [createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 })],
        selectedLibraryId: asLibraryId(1),
      });
      useContentDataStore.setState({ selectedContentId: null });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    expect(capturedSearchResultsListProps?.results).toEqual([searchResult]);
    expect(capturedSearchResultsListProps?.sortMode).toBe("current-library-manual");
  });

  it("passes global-search-recent sort mode to SearchResultsList for global searches", () => {
    const searchResult = {
      id: asContentId(92),
      rapid_id: asContentId(92),
      library_id: asLibraryId(2),
      content_type: "text",
      text_value: "Global search result",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      tags: [],
      is_starred: false,
      position: 0,
      created_at: 1,
      updated_at: 20,
    };

    mockUseContentSearch.mockReturnValue({
      availableSearchTags: [],
      handleClearSearchTags: () => {},
      handleToggleSearchTag: () => {},
      isSearchActive: true,
      searchContentTypes: [],
      searchMatchRapidId: true,
      searchQuery: "global",
      searchResults: [searchResult],
      searchResultsSortMode: "global-search-recent",
      searchScope: "global",
      selectedSearchTags: [],
      setSearchContentTypes: () => {},
      setSearchMatchRapidId: () => {},
      setSearchQuery: () => {},
      setSearchScope: () => {},
    });

    act(() => {
      useLibraryStore.setState({
        libraries: [
          createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 }),
          createLibrary({ id: asLibraryId(2), name: "Library 2", position: 1, created_at: 2, updated_at: 2 }),
        ],
        selectedLibraryId: asLibraryId(1),
      });
      useContentDataStore.setState({ selectedContentId: null });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    expect(capturedSearchResultsListProps?.results).toEqual([searchResult]);
    expect(capturedSearchResultsListProps?.sortMode).toBe("global-search-recent");
  });

  it("sorts search results by the active content sort mode and direction", () => {
    const resultA = {
      id: asContentId(101),
      rapid_id: asContentId(5),
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Result A",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      tags: [],
      is_starred: false,
      position: 1,
      created_at: 1,
      updated_at: 10,
    };
    const resultB = {
      id: asContentId(102),
      rapid_id: asContentId(3),
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Result B",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      tags: [],
      is_starred: false,
      position: 0,
      created_at: 1,
      updated_at: 20,
    };

    mockUseContentSearch.mockReturnValue({
      availableSearchTags: [],
      handleClearSearchTags: () => {},
      handleToggleSearchTag: () => {},
      isSearchActive: true,
      searchContentTypes: [],
      searchMatchRapidId: true,
      searchQuery: "test",
      searchResults: [resultA, resultB],
      searchResultsSortMode: "global-search-recent",
      searchScope: "global",
      selectedSearchTags: [],
      setSearchContentTypes: () => {},
      setSearchMatchRapidId: () => {},
      setSearchQuery: () => {},
      setSearchScope: () => {},
    });

    act(() => {
      useLibraryStore.setState({
        libraries: [createLibrary({ id: asLibraryId(1), name: "Library 1", position: 0, created_at: 1, updated_at: 1 })],
        selectedLibraryId: asLibraryId(1),
      });
      useUiPreferencesStore.setState({ contentSortMode: "rapid-id", contentSortDirection: "asc" });
      useContentDataStore.setState({ selectedContentId: null });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    // sortedSearchResults should sort by rapid_id ascending: 3 (resultB) before 5 (resultA)
    expect(capturedSearchResultsListProps?.results).toEqual([resultB, resultA]);
  });

  it("clears search multi-selection when switching back to the main list", () => {
    act(() => {
      useSelectionStore.getState().toggleWithCtrl(asContentId(77), "search-results");
      useSelectionStore.getState().toggleWithCtrl(asContentId(88), "search-results");
    });

    mockUseContentSearch.mockReturnValue({
      availableSearchTags: [],
      handleClearSearchTags: () => {},
      handleToggleSearchTag: () => {},
      isSearchActive: false,
      searchContentTypes: [],
      searchMatchRapidId: true,
      searchQuery: "",
      searchResults: [],
      searchResultsSortMode: "global-search-recent",
      searchScope: "global",
      selectedSearchTags: [],
      setSearchContentTypes: () => {},
      setSearchMatchRapidId: () => {},
      setSearchQuery: () => {},
      setSearchScope: () => {},
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    expect(useSelectionStore.getState().selectedContentIds).toEqual([]);
    expect(useSelectionStore.getState().selectionScope).toBeNull();
  });

  it("clears selected content on Escape when no modal is open", () => {
    act(() => {
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

    act(() => {
      globalKeydownHandler?.(escEvent);
    });

    expect(escEvent.defaultPrevented).toBe(true);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("does not clear selected content on Escape when another modal is open", () => {
    act(() => {
      useModalStore.setState({ externalDialogOpenCount: 1 });
      useContentDataStore.setState({ selectedContentId: asContentId(42) });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

    act(() => {
      globalKeydownHandler?.(escEvent);
    });

    expect(escEvent.defaultPrevented).toBe(false);
    expect(useContentDataStore.getState().selectedContentId).toBe(42);
  });

  it("does nothing on Escape when no modal is open and no content is selected", () => {
    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

    act(() => {
      globalKeydownHandler?.(escEvent);
    });

    expect(escEvent.defaultPrevented).toBe(false);
    expect(useContentDataStore.getState().selectedContentId).toBeNull();
  });

  it("keeps latest launch-at-startup intent when toggle requests resolve out of order", async () => {
    const tauriWindow = window as unknown as Record<string, unknown>;
    tauriWindow.__TAURI__ = {};

    const getAutostartEnabledMock = vi.mocked(tauriApi.getAutostartEnabled);
    const setAutostartEnabledMock = vi.mocked(tauriApi.setAutostartEnabled);
    getAutostartEnabledMock.mockResolvedValue(false);

    const firstRequest = createDeferred<boolean>();
    const secondRequest = createDeferred<boolean>();
    setAutostartEnabledMock
      .mockImplementationOnce(() => firstRequest.promise)
      .mockImplementationOnce(() => secondRequest.promise);

    try {
      render(<App />);

      act(() => {
        vi.advanceTimersByTime(600);
      });
      vi.useRealTimers();

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Open Settings Center" })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Open Settings Center" }));
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Toggle Launch at Startup" })).toBeInTheDocument();
      });
      const toggleButton = screen.getByRole("button", { name: "Toggle Launch at Startup" });
      fireEvent.click(toggleButton); // false -> true (request #1)
      fireEvent.click(toggleButton); // true -> false (request #2)

      expect(screen.getByTestId("launch-at-startup-state")).toHaveTextContent("false");

      await act(async () => {
        secondRequest.resolve(false);
        await Promise.resolve();
      });
      expect(screen.getByTestId("launch-at-startup-state")).toHaveTextContent("false");

      await act(async () => {
        firstRequest.resolve(true);
        await Promise.resolve();
      });

      expect(screen.getByTestId("launch-at-startup-state")).toHaveTextContent("false");
    } finally {
      delete tauriWindow.__TAURI__;
    }
  });
});
