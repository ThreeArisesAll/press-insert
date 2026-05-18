import React from "react";
import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import { useAppStore } from "../store/useAppStore";
import { useContentStore } from "../store/useContentStore";
import { useModalStore } from "../store/useModalStore";
import { useComboStore } from "../store/useComboStore";
import { useSelectionStore } from "../store/useSelectionStore";
import App from "../App";

let globalKeydownHandler: ((event: KeyboardEvent) => void) | null = null;
let capturedLibraryDndProps: {
  onReorderLibraries?: (
    libraries: Array<{
      id: number;
      name: string;
      library_type: "clipboard" | "custom";
      position: number;
      created_at: number;
      updated_at: number;
    }>,
  ) => void;
} | null = null;
let capturedSearchResultsListProps: {
  results: Array<Record<string, unknown>>;
  sortMode?: string;
  onSelectResult?: (content: Record<string, unknown>, options?: { ctrlKey?: boolean }) => void;
} | null = null;
const mockUseContentSearch = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("@dnd-kit/core", () => ({ useDndContext: () => ({ active: null }) }));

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

vi.mock("../hooks/useContentListCalibration", () => ({
  useContentListCalibration: () => ({
    contentListHeight: 400,
    contentListBottomGapTarget: 0,
    contentListCalibrationMetrics: {
      containerHeight: 500,
      paddingTop: 0,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
      availableHeight: 400,
      listHeight: 400,
      actualBottomGap: 0,
    },
    isContentListCalibrationOpen: false,
    showContentListCalibrationOverlay: false,
    setShowContentListCalibrationOverlay: () => {},
    handleTargetBottomGapChange: () => {},
    handleResetCalibration: () => {},
    contentListAreaRef: { current: null },
  }),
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

vi.mock("../hooks/useGlobalAppShortcuts", async () => {
  return await vi.importActual("../hooks/useGlobalAppShortcuts");
});

vi.mock("../api/tauri", () => ({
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
  LibraryList: ({
    libraries,
    onSelectLibrary,
  }: {
    libraries: Array<{ id: string; name: string }>;
    onSelectLibrary: (id: string) => void;
  }) => (
    <div>
      {libraries.map((library) => (
        <button
          key={library.id}
          type="button"
          data-library-item={library.id}
          onClick={() => onSelectLibrary(library.id)}
        >
          {library.name}
        </button>
      ))}
    </div>
  ),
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

vi.mock("../components/LibraryDndContext", () => ({
  LibraryDndContext: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => {
    capturedLibraryDndProps = props;
    return <>{children}</>;
  },
}));

vi.mock("../components/Tooltip", () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

vi.mock("../components/ContentListCalibrationTools", () => ({
  ContentListCalibrationPanel: () => null,
  ContentListCalibrationOverlay: () => null,
}));

vi.mock("../components/modals", () => ({
  CreateLibraryModal: () => null,
  RenameLibraryModal: () => null,
  DeleteLibraryModal: () => null,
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

  const createLibrary = (id: number, name: string, libraryType: "clipboard" | "custom" = "custom") => ({
    id,
    name,
    library_type: libraryType,
    position: id - 1,
    created_at: id,
    updated_at: id,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    globalKeydownHandler = null;
    capturedLibraryDndProps = null;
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
      useAppStore.setState({
        theme: "light",
        windowBehavior: "always-on-top",
        autoAppendComboSpace: true,
        libraries: [],
        contents: [],
        selectedLibraryId: null,
        inputMode: "normal",
        inputBuffer: "",
        isPremium: false,
        license: null,
      });
      useComboStore.setState({ selectedIds: [] });
      useContentStore.setState({
        contents: [],
        selectedContentId: null,
        hoveredContentId: null,
        dragState: { isLoading: false, errorMessage: null },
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
      useAppStore.setState({
        libraries: [createLibrary(1, "Library 1"), createLibrary(2, "Library 2"), createLibrary(3, "Library 3")],
        selectedLibraryId: 1,
      });
      useContentStore.setState({ selectedContentId: 42 });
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
    expect(useAppStore.getState().selectedLibraryId).toBe(2);
    expect(useContentStore.getState().selectedContentId).toBeNull();

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(leftEvent);
    });
    expect(useAppStore.getState().selectedLibraryId).toBe(1);

    const wrapLeftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(wrapLeftEvent);
    });
    expect(useAppStore.getState().selectedLibraryId).toBe(3);
  });

  it("falls back to first/last library when selection is missing", () => {
    act(() => {
      useAppStore.setState({
        libraries: [createLibrary(1, "Library 1"), createLibrary(2, "Library 2")],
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
    expect(useAppStore.getState().selectedLibraryId).toBe(1);

    act(() => {
      useAppStore.setState({ selectedLibraryId: null });
    });

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(leftEvent);
    });
    expect(useAppStore.getState().selectedLibraryId).toBe(2);
  });

  it("keeps left/right navigation aligned with visual order when clipboard is not first in store array", () => {
    act(() => {
      useAppStore.setState({
        libraries: [
          createLibrary(2, "Work"),
          createLibrary(1, "Clipboard History", "clipboard"),
          createLibrary(3, "Personal"),
        ],
        selectedLibraryId: 1,
      });
      useContentStore.setState({ selectedContentId: 99 });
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

    expect(useAppStore.getState().selectedLibraryId).toBe(2);
    expect(useContentStore.getState().selectedContentId).toBeNull();

    act(() => {
      useAppStore.setState({ selectedLibraryId: 1 });
    });

    const leftEvent = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    act(() => {
      globalKeydownHandler?.(leftEvent);
    });

    expect(useAppStore.getState().selectedLibraryId).toBe(3);
  });

  it("normalizes library order after drag reorder callback so clipboard stays first", () => {
    act(() => {
      useAppStore.setState({
        libraries: [
          createLibrary(1, "Clipboard History", "clipboard"),
          createLibrary(2, "Work"),
          createLibrary(3, "Personal"),
        ],
        selectedLibraryId: 1,
      });
    });

    render(<App />);

    act(() => {
      vi.advanceTimersByTime(600);
    });
    vi.useRealTimers();

    expect(capturedLibraryDndProps?.onReorderLibraries).toBeTypeOf("function");

    act(() => {
      capturedLibraryDndProps?.onReorderLibraries?.([
        createLibrary(2, "Work"),
        createLibrary(3, "Personal"),
        createLibrary(1, "Clipboard History", "clipboard"),
      ]);
    });

    const reordered = useAppStore.getState().libraries;
    expect(reordered.map((library) => library.id)).toEqual([1, 2, 3]);
    expect(reordered.map((library) => library.position)).toEqual([0, 1, 2]);
  });

  it("keeps floating Create Content button above content-list overlays via isolated stacking context", () => {
    act(() => {
      useAppStore.setState({ libraries: [createLibrary(1, "Library 1")], selectedLibraryId: 1 });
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
      id: 77,
      rapid_id: 77,
      library_id: 2,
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
      useAppStore.setState({
        libraries: [createLibrary(1, "Library 1"), createLibrary(2, "Library 2")],
        selectedLibraryId: 1,
        selectedContentId: null,
      });
      useContentStore.setState({ selectedContentId: null });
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
      id: 91,
      rapid_id: 91,
      library_id: 1,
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
      useAppStore.setState({
        libraries: [createLibrary(1, "Library 1")],
        selectedLibraryId: 1,
        selectedContentId: null,
      });
      useContentStore.setState({ selectedContentId: null });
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
      id: 92,
      rapid_id: 92,
      library_id: 2,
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
      useAppStore.setState({
        libraries: [createLibrary(1, "Library 1"), createLibrary(2, "Library 2")],
        selectedLibraryId: 1,
        selectedContentId: null,
      });
      useContentStore.setState({ selectedContentId: null });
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
      id: 101,
      rapid_id: 5,
      library_id: 1,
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
      id: 102,
      rapid_id: 3,
      library_id: 1,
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
      useAppStore.setState({
        libraries: [createLibrary(1, "Library 1")],
        selectedLibraryId: 1,
        selectedContentId: null,
        contentSortMode: "rapid-id",
        contentSortDirection: "asc",
      });
      useContentStore.setState({ selectedContentId: null });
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
      useSelectionStore.getState().toggleWithCtrl(77, "search-results");
      useSelectionStore.getState().toggleWithCtrl(88, "search-results");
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
      useContentStore.setState({ selectedContentId: 42 });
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
    expect(useContentStore.getState().selectedContentId).toBeNull();
  });

  it("does not clear selected content on Escape when another modal is open", () => {
    act(() => {
      useModalStore.setState({ externalDialogOpenCount: 1 });
      useContentStore.setState({ selectedContentId: 42 });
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
    expect(useContentStore.getState().selectedContentId).toBe(42);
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
    expect(useContentStore.getState().selectedContentId).toBeNull();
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
