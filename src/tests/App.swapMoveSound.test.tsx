/**
 * Tests for App.tsx cross-library move (swap) sound effect
 *
 * Covers the handleMoveToLibrary callback added in commit 1a147df:
 * - Plays success sound after cross-library content move
 * - Clears shared swap state after move completes
 * - Early return when no shared swap content ids exist
 */

import { asContentId, asLibraryId } from "../types";
import React, { useCallback, useMemo } from "react";
import { act, render } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useContentDataStore } from "../store/useContentDataStore";
import { useContentUiStore } from "../store/useContentStore";
import { moveContentsBetweenLibraries } from "../store/useContentDataStore";
import { useModalStore } from "../store/useModalStore";
import { useComboStore } from "../store/useComboStore";
import { useSelectionStore } from "../store/useSelectionStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useLicenseStore } from "../store/useLicenseStore";
import { useLibraryHandlers } from "../hooks/useLibraryHandlers";
import { LibraryList } from "../components/LibraryList";
import App from "../App";

let capturedLibraryListProps: Record<string, unknown> | null = null;
const mockUseContentSearch = vi.fn();
const mockPlaySound = vi.fn();

// Use vi.hoisted to create a ref that the vi.mock factory can reference.
const { mockAppShellRef } = vi.hoisted(() => ({ mockAppShellRef: { current: null as React.ComponentType | null } }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../hooks/useGlobalKeydown", () => ({ useGlobalKeydown: () => {}, stopGlobalKeydownDispatch: vi.fn() }));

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

vi.mock("../hooks/useEscKeyInterceptor", () => ({ useEscKeyInterceptor: () => {} }));
vi.mock("../hooks/useGlobalAppShortcuts", () => ({ useGlobalAppShortcuts: () => {} }));
vi.mock("../hooks/useTauriEventListener", () => ({ useTauriEventListener: () => {} }));

// Mock AppShell with a lightweight wrapper that delegates to mockAppShellRef.current.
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

vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));

vi.mock("../components/NavBar", () => ({ NavBar: () => null }));
vi.mock("../components/ContentList", () => ({ ContentList: () => null }));
vi.mock("../components/SearchResultsList", () => ({ SearchResultsList: () => null }));
vi.mock("../components/UserGuideModal", () => ({ UserGuideModal: () => null }));

vi.mock("../components/LibraryList", () => ({
  LibraryList: (props: Record<string, unknown>) => {
    capturedLibraryListProps = props;
    return <div data-testid="library-list" />;
  },
}));

vi.mock("../components/Tooltip", () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

vi.mock("../components/modals", () => ({
  CreateLibraryModal: () => null,
  RenameLibraryModal: () => null,
  DeleteLibraryModal: () => null,
  LibraryImportExportWizardModal: () => null,
  SettingsCenterModal: () => null,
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
  LicenseManager: () => null,
  NotificationCenter: () => null,
  Plus: () => <span>+</span>,
}));

vi.mock("../components/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../components/LoadingState", () => ({ LoadingState: () => <div>Loading</div> }));
vi.mock("../components/SearchPanel", () => ({ SearchPanel: () => null }));
vi.mock("../components/ContentList/SortModeSelector", () => ({ SortModeSelector: () => null }));
vi.mock("../components/ContentList/SortDirectionToggle", () => ({ SortDirectionToggle: () => null }));
vi.mock("../components/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../components/CreateContentButton", () => ({ CreateContentButton: () => null }));

// ---------------------------------------------------------------------------
// MockAppShell — uses real useLibraryHandlers to test handleMoveToLibrary
// ---------------------------------------------------------------------------

function MockAppShell() {
  // Non-persist stores via hooks
  const openRenameLibraryModal = useModalStore((s) => s.openRenameLibraryModal);
  const openDeleteLibraryModal = useModalStore((s) => s.openDeleteLibraryModal);
  const openClearLibraryModal = useModalStore((s) => s.openClearLibraryModal);
  const openCreateContentModal = useModalStore((s) => s.openCreateContentModal);
  const openCreateLibraryModal = useModalStore((s) => s.openCreateLibraryModal);

  // Persist stores via getState() to avoid re-render loops with fake timers
  const libraries = useLibraryStore.getState().libraries;
  const selectedLibraryId = useLibraryStore.getState().selectedLibraryId;

  const libraryById = useMemo(() => {
    const map = new Map<number, (typeof libraries)[number]>();
    for (const lib of libraries) {
      map.set(lib.id, lib);
    }
    return map;
  }, [libraries]);

  const showAppNotice = useCallback(() => {}, []);

  // Use the real useLibraryHandlers to test handleMoveToLibrary
  const { handleMoveToLibrary } = useLibraryHandlers({
    showAppNotice,
    libraryById,
    selectedLibraryId,
    openRenameLibraryModal,
    openDeleteLibraryModal,
    openClearLibraryModal,
    openCreateContentModal,
  });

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

  return (
    <div>
      <LibraryList
        libraries={libraryListData}
        selectedLibraryId={selectedLibraryId?.toString() || ""}
        onSelectLibrary={() => {}}
        onCreateLibrary={openCreateLibraryModal}
        onLibraryContextMenu={() => {}}
        onRenameLibrary={() => {}}
        onDeleteLibrary={() => {}}
        onClearLibrary={() => {}}
        onMoveLibraryLeft={() => {}}
        onMoveLibraryRight={() => {}}
        onMoveToLibrary={handleMoveToLibrary}
      />
    </div>
  );
}

// Wire up the mock ref
mockAppShellRef.current = MockAppShell;

describe("App handleMoveToLibrary cross-library move sound", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    capturedLibraryListProps = null;
    mockPlaySound.mockClear();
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
      useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
    });
  });

  afterEach(() => {
    if (vi.isFakeTimers()) {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it("plays success sound after cross-library content move", async () => {
    act(() => {
      useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1), asContentId(2)], sharedSwapSourceLibraryId: asLibraryId(5) });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    expect(capturedLibraryListProps).not.toBeNull();
    const onMoveToLibrary = capturedLibraryListProps!.onMoveToLibrary as (libraryId: string) => void;
    expect(onMoveToLibrary).toBeDefined();

    // Trigger the cross-library move
    await act(async () => {
      onMoveToLibrary("10");
      await Promise.resolve();
    });

    // playSound should have been called with the success sound path
    expect(mockPlaySound).toHaveBeenCalledWith("/sounds/success-3.mp3");

    // sharedSwapContentIds should be cleared after the move
    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
    expect(useContentUiStore.getState().sharedSwapSourceLibraryId).toBeNull();
  });

  it("does nothing when sharedSwapContentIds is empty", async () => {
    act(() => {
      useContentUiStore.setState({ sharedSwapContentIds: [], sharedSwapSourceLibraryId: null });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const onMoveToLibrary = capturedLibraryListProps!.onMoveToLibrary as (libraryId: string) => void;
    expect(onMoveToLibrary).toBeDefined();

    mockPlaySound.mockClear();

    await act(async () => {
      onMoveToLibrary("10");
    });

    // No sound should be played when there's nothing to move
    expect(mockPlaySound).not.toHaveBeenCalled();
  });

  it("clears shared swap state after move completes even when moveContentsBetweenLibraries resolves", async () => {
    act(() => {
      useContentUiStore.setState({ sharedSwapContentIds: [asContentId(1), asContentId(2)], sharedSwapSourceLibraryId: asLibraryId(5) });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    const onMoveToLibrary = capturedLibraryListProps!.onMoveToLibrary as (libraryId: string) => void;
    expect(onMoveToLibrary).toBeDefined();

    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([1, 2]);

    await act(async () => {
      onMoveToLibrary("10");
      await Promise.resolve();
    });

    // State should be cleared after the move promise chain settles
    expect(useContentUiStore.getState().sharedSwapContentIds).toEqual([]);
  });
});
