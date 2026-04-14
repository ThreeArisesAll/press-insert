import React, { Suspense, useEffect, useMemo, useCallback, useLayoutEffect, useRef, useState } from "react";
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useDndContext } from '@dnd-kit/core';
import { NavBar } from "./components/NavBar";
import { LibraryList } from "./components/LibraryList";
import { DraggableContentList } from "./components/DraggableContentList";
import { LicenseManager, NotificationCenter, Plus } from "./components";
import { SearchPanel } from "./components/SearchPanel";
import { EmptyState } from "./components/EmptyState";
import { LoadingState } from "./components/LoadingState";
import { LibraryDndContext } from "./components/LibraryDndContext";
import { Tooltip } from "./components/Tooltip";
import type { ContentListCalibrationMetrics } from "./components/ContentListCalibrationTools";
import { InputIndicator } from "./components/InputIndicator";
import { ComboIndicator } from "./components/ComboIndicator";
import { useQuickInsert } from "./hooks/useQuickInsert";
import { useComboInsert } from "./hooks/useComboInsert";
import { useAiEngineConfig } from "./hooks/useAiEngineConfig";
import { useAppInitialization } from "./hooks/useAppInitialization";
import { useContentSearch } from "./hooks/useContentSearch";
import { useDataLoader } from "./hooks/useDataLoader";
import { useDesktopSettings } from "./hooks/useDesktopSettings";
import { useLibraryRefresh } from "./hooks/useLibraryRefresh";
import { useWindowBehaviorSync } from "./hooks/useWindowBehaviorSync";
import { useQuickInsertKeyHandler } from "./hooks/useQuickInsertKeyHandler";
import { useInsertTimingLog } from "./hooks/useInsertTimingLog";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./hooks/useGlobalKeydown";
import {
  useAppStore,
  useModalStore,
  useContentStore,
  getContentsByLibraryId,
  useAppLibraryViewData,
  useLibraries,
  useContents,
  useTheme,
  applyThemeToDocument,
  useWindowBehavior,
  useIsPremium,
  useNotificationStore,
  useTemplateVariablesStore,
} from "./store";
import { clearSelectedContentIdInStores, setSelectedContentIdInStores } from "./store/selectedContentSync";
import {
  createLibrary as createLibraryApi,
  updateLibrary as updateLibraryApi,
  deleteLibrary as deleteLibraryApi,
  updateContentsPositions as updateContentsPositionsApi,
} from "./api/tauri";
import { calculateContentListHeight, MIN_CONTENT_LIST_HEIGHT } from "./utils/contentListLayout";
import { shouldIgnoreKeyboardTarget } from "./utils/keyboardTarget";
import { hasTauriEventBridge, isTauriEnvironment } from "./utils/tauriEnvironment";
import { Library, Content } from "./types";

const USER_GUIDE_HIDE_ON_STARTUP_KEY = "press-insert-user-guide-hide-on-startup";
const LEGACY_USER_GUIDE_SEEN_KEY = "press-insert-welcome-seen";
const CONTENT_LIST_BOTTOM_GAP_TARGET_KEY = "press-insert-content-list-bottom-gap-target";
const CONTENT_LIST_CALIBRATION_OPEN_KEY = "press-insert-content-list-calibration-open";
const CONTENT_LIST_CALIBRATION_OVERLAY_KEY = "press-insert-content-list-calibration-overlay";
const CONTENT_LIST_BOTTOM_GAP_TARGET_DEFAULT = 0;
const CONTENT_LIST_BOTTOM_GAP_TARGET_MIN = -24;
const CONTENT_LIST_BOTTOM_GAP_TARGET_MAX = 64;

const DEFAULT_CONTENT_LIST_CALIBRATION_METRICS: ContentListCalibrationMetrics = {
  containerHeight: 0,
  paddingTop: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  paddingRight: 0,
  availableHeight: 0,
  listHeight: 0,
  actualBottomGap: 0,
};

function lazyModal<TProps>(
  selectComponent: (module: typeof import("./components/modals")) => React.ComponentType<TProps>,
): React.LazyExoticComponent<React.ComponentType<TProps>> {
  return React.lazy(async () => {
    const module = await import("./components/modals");
    return { default: selectComponent(module) };
  });
}

const LazyCreateLibraryModal = lazyModal((module) => module.CreateLibraryModal);
const LazyRenameLibraryModal = lazyModal((module) => module.RenameLibraryModal);
const LazyDeleteLibraryModal = lazyModal((module) => module.DeleteLibraryModal);
const LazyLibraryImportExportWizardModal = lazyModal(
  (module) => module.LibraryImportExportWizardModal,
);
const LazySettingsCenterModal = lazyModal((module) => module.SettingsCenterModal);
const LazyCreateContentModal = lazyModal((module) => module.CreateContentModal);
const LazyEditContentModal = lazyModal((module) => module.EditContentModal);
const LazyDeleteContentModal = lazyModal((module) => module.DeleteContentModal);
const LazyMoveContentModal = lazyModal((module) => module.MoveContentModal);
const LazyTemplateVariablesModal = lazyModal((module) => module.TemplateVariablesModal);
const LazyLongTextEditModal = lazyModal((module) => module.LongTextEditModal);
const LazySearchResultsList = React.lazy(async () => {
  const module = await import("./components/SearchResultsList");
  return { default: module.SearchResultsList };
});
const LazyContentListCalibrationPanel = React.lazy(async () => {
  const module = await import("./components/ContentListCalibrationTools");
  return { default: module.ContentListCalibrationPanel };
});
const LazyContentListCalibrationOverlay = React.lazy(async () => {
  const module = await import("./components/ContentListCalibrationTools");
  return { default: module.ContentListCalibrationOverlay };
});
const LazyUserGuideModal = React.lazy(async () => {
  const module = await import("./components/UserGuideModal");
  return { default: module.UserGuideModal };
});

function orderLibrariesForDisplay(libraries: Library[]): Library[] {
  const clipboardLibraries = libraries.filter((library) => library.library_type === "clipboard");
  const customLibraries = libraries.filter((library) => library.library_type !== "clipboard");
  return [...clipboardLibraries, ...customLibraries];
}

function getStoredNumber(key: string, fallbackValue: number): number {
  const rawValue = localStorage.getItem(key);
  if (rawValue === null) return fallbackValue;
  const parsedValue = Number(rawValue);
  return Number.isFinite(parsedValue) ? parsedValue : fallbackValue;
}

function getStoredBoolean(key: string, fallbackValue: boolean): boolean {
  const rawValue = localStorage.getItem(key);
  if (rawValue === null) return fallbackValue;
  return rawValue === "true";
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getHideUserGuideOnStartupPreference(): boolean {
  const savedPreference = localStorage.getItem(USER_GUIDE_HIDE_ON_STARTUP_KEY);
  if (savedPreference !== null) {
    return savedPreference === "true";
  }

  // Backward compatibility: previous versions used a one-time "welcome seen" key.
  return localStorage.getItem(LEGACY_USER_GUIDE_SEEN_KEY) === "true";
}

interface FloatingAddContentButtonProps {
  isVisible: boolean;
  onCreateContent: () => void;
}

const FloatingAddContentButton: React.FC<FloatingAddContentButtonProps> = ({
  isVisible,
  onCreateContent,
}) => {
  const { active } = useDndContext();

  if (!isVisible) {
    return null;
  }

  const isDragging = active !== null;
  const button = (
    <button
      type="button"
      onClick={isDragging ? undefined : onCreateContent}
      className={`absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center w-14 h-14 bg-secondary text-background rounded-full hover:text-foreground transition-colors duration-200 perfect-flat ${isDragging ? "pointer-events-none" : ""}`}
      aria-label="Add Content"
      aria-disabled={isDragging}
      tabIndex={isDragging ? -1 : undefined}
    >
      <Plus className="w-6 h-6" />
    </button>
  );

  if (isDragging) {
    return button;
  }

  return (
    <Tooltip content="Add Content" placement="top">
      {button}
    </Tooltip>
  );
};

// ============================================================================
// Main App Component
// ============================================================================

/**
 * App Component
 * Press Insert main app entry point with complete layout and features
 */
const App = () => {
  // ========================================================================
  // State Management - Use selective selectors to avoid unnecessary re-renders
  // ========================================================================

  // Data selectors - useAppStore is the authoritative owner for domain data.
  const libraries = useLibraries();
  const contents = useContents();
  const {
    contentCountByLibrary,
    currentContents,
    customLibraryCount,
    libraryById,
    libraryListData,
  } = useAppLibraryViewData();
  const dragState = useContentStore((state) => state.dragState);
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const theme = useTheme();
  const windowBehavior = useWindowBehavior();
  const isPremium = useIsPremium();
  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);
  const directInsertEnabled = useAppStore((state) => state.directInsertEnabled);
  const contentItemTooltipEnabled = useAppStore((state) => state.contentItemTooltipEnabled);

  // Get selected IDs from store with selective selector
  const selectedLibraryId = useAppStore((state) => state.selectedLibraryId);
  const inputMode = useAppStore((state) => state.inputMode);

  // Actions - Get function references directly (they are stable and won't change)
  const setTheme = useAppStore((state) => state.setTheme);
  const setWindowBehavior = useAppStore((state) => state.setWindowBehavior);
  const setAutoAppendComboSpace = useAppStore((state) => state.setAutoAppendComboSpace);
  const setContentItemTooltipEnabled = useAppStore((state) => state.setContentItemTooltipEnabled);
  const addLibrary = useAppStore((state) => state.addLibrary);
  const setAppLibraries = useAppStore((state) => state.setLibraries);
  const updateAppLibrary = useAppStore((state) => state.updateLibrary);
  const deleteLibrary = useAppStore((state) => state.deleteLibrary);
  const setSelectedLibraryId = useAppStore((state) => state.setSelectedLibraryId);
  const setInputMode = useAppStore((state) => state.setInputMode);

  // Modal store - selectors for individual values to prevent reference changes
  const openCreateContentModal = useModalStore((state) => state.openCreateContentModal);
  const openCreateLibraryModal = useModalStore((state) => state.openCreateLibraryModal);
  const openSettingsCenter = useModalStore((state) => state.openSettingsCenter);
  const openImportExportWizard = useModalStore((state) => state.openImportExportWizard);
  const openRenameLibraryModal = useModalStore((state) => state.openRenameLibraryModal);
  const openDeleteLibraryModal = useModalStore((state) => state.openDeleteLibraryModal);

  const isSettingsCenterOpen = useModalStore((state) => state.isSettingsCenterOpen);
  const closeSettingsCenter = useModalStore((state) => state.closeSettingsCenter);
  const isCreateContentModalOpen = useModalStore((state) => state.isCreateContentModalOpen);
  const isCreateLibraryModalOpen = useModalStore((state) => state.isCreateLibraryModalOpen);
  const closeCreateLibraryModal = useModalStore((state) => state.closeCreateLibraryModal);
  const isEditContentModalOpen = useModalStore((state) => state.isEditContentModalOpen);
  const isImportExportWizardOpen = useModalStore((state) => state.isImportExportWizardOpen);
  const closeImportExportWizard = useModalStore((state) => state.closeImportExportWizard);
  const isDeleteContentModalOpen = useModalStore((state) => state.isDeleteContentModalOpen);
  const isRenameLibraryModalOpen = useModalStore((state) => state.isRenameLibraryModalOpen);
  const closeRenameLibraryModal = useModalStore((state) => state.closeRenameLibraryModal);
  const isMoveContentModalOpen = useModalStore((state) => state.isMoveContentModalOpen);
  const isDeleteLibraryModalOpen = useModalStore((state) => state.isDeleteLibraryModalOpen);
  const closeDeleteLibraryModal = useModalStore((state) => state.closeDeleteLibraryModal);
  const isUserGuideModalOpen = useModalStore((state) => state.isUserGuideModalOpen);
  const openUserGuideModal = useModalStore((state) => state.openUserGuideModal);
  const closeUserGuideModal = useModalStore((state) => state.closeUserGuideModal);
  const isLicenseManagerOpen = useModalStore((state) => state.isLicenseManagerOpen);
  const openLicenseManager = useModalStore((state) => state.openLicenseManager);
  const closeLicenseManager = useModalStore((state) => state.closeLicenseManager);
  const isLongTextEditModalOpen = useModalStore((state) => state.isLongTextEditModalOpen);
  const renamingLibraryId = useModalStore((state) => state.renamingLibraryId);
  const deletingLibraryId = useModalStore((state) => state.deletingLibraryId);
  const isTemplateVariablesModalOpen = useTemplateVariablesStore(
    (state) => state.activeDialogMode === "inline" && state.isOpen,
  );

  // ========================================================================
  // Local State
  // ========================================================================

  const [hideUserGuideOnStartup, setHideUserGuideOnStartup] = useState(getHideUserGuideOnStartupPreference);
  const [isLoading, setIsLoading] = useState(true);
  const [contentListHeight, setContentListHeight] = useState(MIN_CONTENT_LIST_HEIGHT);
  const [contentListBottomGapTarget, setContentListBottomGapTarget] = useState(() => {
    const storedValue = getStoredNumber(CONTENT_LIST_BOTTOM_GAP_TARGET_KEY, CONTENT_LIST_BOTTOM_GAP_TARGET_DEFAULT);
    return clampNumber(storedValue, CONTENT_LIST_BOTTOM_GAP_TARGET_MIN, CONTENT_LIST_BOTTOM_GAP_TARGET_MAX);
  });
  const [isContentListCalibrationOpen, setIsContentListCalibrationOpen] = useState(() => {
    return getStoredBoolean(CONTENT_LIST_CALIBRATION_OPEN_KEY, false);
  });
  const [showContentListCalibrationOverlay, setShowContentListCalibrationOverlay] = useState(() => {
    return getStoredBoolean(CONTENT_LIST_CALIBRATION_OVERLAY_KEY, true);
  });
  const [contentListCalibrationMetrics, setContentListCalibrationMetrics] = useState<ContentListCalibrationMetrics>(
    DEFAULT_CONTENT_LIST_CALIBRATION_METRICS,
  );
  const contentListAreaRef = useRef<HTMLDivElement | null>(null);

  const showAppNotice = useCallback((message: string, type: "info" | "error" = "info") => {
    enqueueNotification({ message, type });
  }, [enqueueNotification]);
  const { aiEngineConfig, handleAiEngineConfigChange, handleValidateAiProvider } = useAiEngineConfig();
  useInsertTimingLog();
  const {
    availableSearchTags,
    handleClearSearchTags,
    handleToggleSearchTag,
    isSearchActive,
    searchContentTypes,
    searchMatchDisplayId,
    searchQuery,
    searchResults,
    searchScope,
    selectedSearchTags,
    setSearchContentTypes,
    setSearchMatchDisplayId,
    setSearchQuery,
    setSearchScope,
  } = useContentSearch({
    contents,
    currentLibraryContents: currentContents,
    libraries,
    selectedLibraryId,
  });
  const {
    handleDirectInsertToggle,
    handleLaunchAtStartupToggle,
    insertDiagnostics,
    isLaunchAtStartupAvailable,
    launchAtStartupEnabled,
  } = useDesktopSettings({
    isSettingsCenterOpen,
    showAppNotice,
  });
  const {
    reloadAllDataAfterImport,
    replaceLibraryContents,
    syncLibrariesContents,
  } = useLibraryRefresh();

  useEffect(() => {
    if (!isTauriEnvironment()) {
      return;
    }

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    window.addEventListener('contextmenu', handleContextMenu);
    return () => {
      window.removeEventListener('contextmenu', handleContextMenu);
    };
  }, []);

  useEffect(() => {
    if (!hasTauriEventBridge()) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | null = null;

    listen<string>('pi://lookup_failed', (event) => {
      const message = typeof event.payload === 'string' && event.payload.trim().length > 0
        ? event.payload
        : 'Unable to resolve #- trigger content.';
      showAppNotice(message, 'error');
    })
      .then((cleanup) => {
        if (disposed) {
          cleanup();
          return;
        }
        unlisten = cleanup;
      })
      .catch((error) => {
        console.error('[App] Failed to listen for pi://lookup_failed:', error);
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [showAppNotice]);

  const persistUserGuidePreference = useCallback((hideOnStartup: boolean) => {
    setHideUserGuideOnStartup(hideOnStartup);
    localStorage.setItem(USER_GUIDE_HIDE_ON_STARTUP_KEY, String(hideOnStartup));
    localStorage.removeItem(LEGACY_USER_GUIDE_SEEN_KEY);
  }, []);

  const handleUserGuideModalClose = useCallback((hideOnStartup: boolean) => {
    persistUserGuidePreference(hideOnStartup);
    closeUserGuideModal();
  }, [persistUserGuidePreference, closeUserGuideModal]);

  const handleOpenUserGuide = useCallback(() => {
    openUserGuideModal();
  }, [openUserGuideModal]);

  useEffect(() => {
    if (!getHideUserGuideOnStartupPreference()) {
      openUserGuideModal();
    }
  }, [openUserGuideModal]);

  // ========================================================================
  // Quick Insert Feature
  // ========================================================================

  const quickInsertResult = useQuickInsert({
    onInsertError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  // ========================================================================
  // Combo Insert Feature
  // ========================================================================

  // Get combo indicator data from hook
  const comboIndicatorData = useComboInsert();

  // ========================================================================
  // App Initialization
  // ========================================================================

  useAppInitialization();

  // Load data from database and listen for clipboard events
  const { isLoading: isDataLoading, error: dataLoadError } = useDataLoader();

  // ========================================================================
  // Initialization
  // ========================================================================

  useEffect(() => {
    // Simulate initialization loading
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 500);

    return () => clearTimeout(timer);
  }, []);

  // App theme
  useEffect(() => {
    applyThemeToDocument(theme);

    // Listen for system theme changes
    if (theme === "system") {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      const handler = () => applyThemeToDocument("system");
      mediaQuery.addEventListener("change", handler);
      return () => mediaQuery.removeEventListener("change", handler);
    }
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(CONTENT_LIST_BOTTOM_GAP_TARGET_KEY, String(contentListBottomGapTarget));
  }, [contentListBottomGapTarget]);

  useEffect(() => {
    localStorage.setItem(CONTENT_LIST_CALIBRATION_OPEN_KEY, String(isContentListCalibrationOpen));
  }, [isContentListCalibrationOpen]);

  useEffect(() => {
    localStorage.setItem(CONTENT_LIST_CALIBRATION_OVERLAY_KEY, String(showContentListCalibrationOverlay));
  }, [showContentListCalibrationOverlay]);

  useEffect(() => {
    const handleCalibrationToggle = (event: KeyboardEvent) => {
      const activeElement = document.activeElement as HTMLElement | null;
      const isTypingElement = activeElement?.tagName === "INPUT"
        || activeElement?.tagName === "TEXTAREA"
        || activeElement?.isContentEditable;

      if (isTypingElement) {
        return;
      }

      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        setIsContentListCalibrationOpen((isOpen) => !isOpen);
      }
    };

    window.addEventListener("keydown", handleCalibrationToggle);
    return () => window.removeEventListener("keydown", handleCalibrationToggle);
  }, []);

  // ============================================================================
  // Window Behavior Sync
  // ============================================================================
  // Sync window behavior state from backend (tray menu changes, etc.)
  // This hook handles event listening and focus-based state synchronization
  // ============================================================================
  useWindowBehaviorSync();

  // ============================================================================
  // Quick Insert Key Handler
  // ============================================================================
  // Handle Enter key for quick insert - independent of InsertWindow component
  // ============================================================================
  useQuickInsertKeyHandler({
    onInserted: (result) => {
      if (result.needs_manual_paste) {
        showAppNotice(result.message || "Manual paste required. Press Ctrl/Cmd+V to paste.", "info");
      }
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      showAppNotice(message || "Failed to insert content.", "error");
    },
  });

  // ============================================================================
  // Responsive Content List Height
  // ============================================================================
  // Observe content area size and derive list viewport height from actual layout
  // ============================================================================
  useLayoutEffect(() => {
    const contentListArea = contentListAreaRef.current;
    if (!contentListArea) {
      setContentListHeight((currentHeight) => {
        return currentHeight === MIN_CONTENT_LIST_HEIGHT ? currentHeight : MIN_CONTENT_LIST_HEIGHT;
      });
      return;
    }

    const updateHeight = () => {
      const style = window.getComputedStyle(contentListArea);
      const paddingTop = Number.parseFloat(style.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
      const paddingRight = Number.parseFloat(style.paddingRight) || 0;
      const availableHeight = Math.floor(
        Math.max(0, contentListArea.clientHeight - paddingTop - paddingBottom),
      );
      const nextHeight = calculateContentListHeight(
        contentListArea.clientHeight,
        paddingTop,
        paddingBottom,
        MIN_CONTENT_LIST_HEIGHT,
        contentListBottomGapTarget,
      );
      const actualBottomGap = Math.max(0, availableHeight - nextHeight);

      setContentListHeight((currentHeight) => {
        return currentHeight === nextHeight ? currentHeight : nextHeight;
      });

      setContentListCalibrationMetrics({
        containerHeight: contentListArea.clientHeight,
        paddingTop,
        paddingBottom,
        paddingLeft,
        paddingRight,
        availableHeight,
        listHeight: nextHeight,
        actualBottomGap,
      });
    };

    updateHeight();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(contentListArea);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateHeight);
    return () => window.removeEventListener("resize", updateHeight);
  }, [contentListBottomGapTarget, isLoading, isDataLoading]);

  const renamingLibraryInfo = renamingLibraryId ? libraryById.get(renamingLibraryId) ?? null : null;
  const deletingLibraryInfo = deletingLibraryId ? libraryById.get(deletingLibraryId) ?? null : null;

  // ========================================================================
  // Handler Functions
  // ========================================================================

  const handleSelectLibrary = useCallback(
    (libraryId) => {
      const id = parseInt(libraryId, 10);
      setSelectedLibraryId(id);
      clearSelectedContentIdInStores();
    },
    [setSelectedLibraryId],
  );

  const handleSelectSearchResult = useCallback((content: Content) => {
    setSelectedLibraryId(content.library_id);
    setSelectedContentIdInStores(content.id);
  }, [setSelectedLibraryId]);

  const handleThemeChange = useCallback(
    (newTheme) => {
      setTheme(newTheme);
    },
    [setTheme],
  );

  const handleWindowBehaviorChange = useCallback(
    (newBehavior) => {
      setWindowBehavior(newBehavior);
    },
    [setWindowBehavior],
  );

  const handleContentListBottomGapTargetChange = useCallback((value: number) => {
    setContentListBottomGapTarget(
      clampNumber(value, CONTENT_LIST_BOTTOM_GAP_TARGET_MIN, CONTENT_LIST_BOTTOM_GAP_TARGET_MAX),
    );
  }, []);

  const handleResetContentListCalibration = useCallback(() => {
    setContentListBottomGapTarget(CONTENT_LIST_BOTTOM_GAP_TARGET_DEFAULT);
    setShowContentListCalibrationOverlay(true);
  }, []);

  const handleCreateLibrary = useCallback(
    async (name) => {
      try {
        const createdLibrary = await createLibraryApi(name, 'custom');
        addLibrary(createdLibrary);
        setSelectedLibraryId(createdLibrary.id);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('Failed to create library:', errorMessage);
        throw new Error(errorMessage);
      }
    },
    [addLibrary, setSelectedLibraryId],
  );

  const handleRenameLibrary = useCallback(
    async (id, name) => {
      try {
        const updatedLibrary = await updateLibraryApi(id, name);
        updateAppLibrary(id, { name: updatedLibrary.name, updated_at: updatedLibrary.updated_at });
      } catch (error) {
        console.error('Failed to rename library:', error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to rename library: ${message}`, "error");
      }
    },
    [showAppNotice, updateAppLibrary],
  );

  const handleDeleteLibrary = useCallback(
    async (id) => {
      try {
        await deleteLibraryApi(id);
        deleteLibrary(id);
      } catch (error) {
        console.error('Failed to delete library:', error);
        const message = error instanceof Error ? error.message : String(error);
        showAppNotice(`Failed to delete library: ${message}`, "error");
      }
    },
    [deleteLibrary, showAppNotice],
  );

  const handleLibraryContextMenu = useCallback(
    (_libraryId, event) => {
      event.preventDefault();
      // Reserved for custom context menu integration.
    },
    [],
  );

  const handleCreateContent = useCallback(() => {
    openCreateContentModal();
  }, [openCreateContentModal]);

  // Memoized handlers for LibraryList to avoid inline function creation on each render
  const handleRenameLibraryClick = useCallback((libraryId: string) => {
    openRenameLibraryModal(parseInt(libraryId, 10));
  }, [openRenameLibraryModal]);

  const handleDeleteLibraryClick = useCallback((libraryId: string) => {
    openDeleteLibraryModal(parseInt(libraryId, 10));
  }, [openDeleteLibraryModal]);

  // Handle content movement between libraries
  const handleMoveContent = useCallback(
    async (contentId: number, fromLibraryId: number, toLibraryId: number) => {
      const { moveContentBetweenLibraries } = useContentStore.getState();
      // Store now derives fromLibraryId internally - only pass contentId and toLibraryId
      await moveContentBetweenLibraries(contentId, toLibraryId);

      // Keep drag/drop interaction responsive: run consistency sync in background.
      void (async () => {
        await syncLibrariesContents([fromLibraryId, toLibraryId]);
      })();

      // Keep current library selected to avoid expensive cross-library panel switch on drop.
      clearSelectedContentIdInStores();
    },
    [syncLibrariesContents]
  );

  // Handle library reordering
  const handleReorderLibraries = useCallback((reorderedLibraries: Library[]) => {
    const orderedLibraries = orderLibrariesForDisplay(reorderedLibraries);
    const normalizedLibraries = orderedLibraries.map((library, index) => ({
      ...library,
      position: index,
    }));

    setAppLibraries(normalizedLibraries);

    // Persist the new order in backend.
    void (async () => {
      try {
        await Promise.all(
          normalizedLibraries.map((library, index) =>
            invoke('update_library_position', {
              input: {
                id: library.id,
                position: index,
              },
            })
          )
        );
      } catch (error) {
        console.error('Failed to persist library reorder:', error);
        try {
          const refreshedLibraries = await invoke<Library[]>('get_libraries');
          setAppLibraries(refreshedLibraries);
        } catch (refreshError) {
          console.error('Failed to recover libraries after reorder failure:', refreshError);
        }
      }
    })();
  }, [setAppLibraries]);

  // Handle content reordering within a library
  const handleReorderContent = useCallback((libraryId: number, updatedContents: Content[]) => {
    const appState = useAppStore.getState();
    const currentLibraryContents = getContentsByLibraryId(appState.contents, libraryId);

    const currentPositionById = new Map(
      currentLibraryContents.map((content) => [content.id, content.position])
    );

    const changedPositions = updatedContents
      .filter((content) => currentPositionById.get(content.id) !== content.position)
      .map((content) => ({
        id: content.id,
        position: content.position,
      }));

    if (changedPositions.length === 0) {
      return;
    }

    // Optimistic update: apply reorder immediately for smooth UI feedback.
    replaceLibraryContents(libraryId, updatedContents);

    void (async () => {
      try {
        await updateContentsPositionsApi(libraryId, changedPositions);
      } catch (error) {
        console.error('Failed to reorder contents:', error);
        await syncLibrariesContents([libraryId]);
      }
    })();
  }, [replaceLibraryContents, syncLibrariesContents]);

  // ========================================================================
  // Global Keyboard Shortcuts
  // ========================================================================

  const handleEscapeKey = useCallback((): boolean => {
    if (isLicenseManagerOpen) {
      closeLicenseManager();
      return true;
    }

    if (useModalStore.getState().isAnyModalOpen()) {
      return false;
    }

    const currentSelectedContentId = useContentStore.getState().selectedContentId;
    if (currentSelectedContentId !== null) {
      clearSelectedContentIdInStores();
      return true;
    }

    return false;
  }, [isLicenseManagerOpen, closeLicenseManager]);

  const handleGlobalKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (handleEscapeKey()) {
        event.preventDefault();
      }
      return;
    }

    // Don't handle if any modal is open - prevents interference with modal interactions
    if (useModalStore.getState().isAnyModalOpen()) {
      return;
    }

    const target = event.target as HTMLElement | null;
    const isEditableTarget = shouldIgnoreKeyboardTarget(target, {
      blockedTags: ["INPUT", "TEXTAREA", "SELECT"],
    });
    const normalizedKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;

    // Ignore global shortcuts while typing in inputs/editors.
    if (isEditableTarget) {
      return;
    }

    // Cmd/Ctrl + Shift + N to create new library
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && normalizedKey === "n") {
      event.preventDefault();
      openCreateLibraryModal();
      return;
    }

    // Cmd/Ctrl + N to create new content
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && normalizedKey === "n") {
      event.preventDefault();
      const currentSelectedLibraryId = useAppStore.getState().selectedLibraryId;
      if (currentSelectedLibraryId !== null) {
        openCreateContentModal();
      }
      return;
    }

    // Library navigation: left/right arrows
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      stopGlobalKeydownDispatch(event);

      // Read latest state directly from store to avoid stale closure values.
      const state = useAppStore.getState();
      const stateLibraries = orderLibrariesForDisplay(state.libraries);
      const currentSelectedId = state.selectedLibraryId;

      if (stateLibraries.length === 0) {
        return;
      }

      const currentIndex = stateLibraries.findIndex((lib) => lib.id === currentSelectedId);
      const newIndex = currentIndex === -1
        ? (event.key === "ArrowRight" ? 0 : stateLibraries.length - 1)
        : (event.key === "ArrowRight"
          ? (currentIndex + 1) % stateLibraries.length
          : (currentIndex - 1 + stateLibraries.length) % stateLibraries.length);

      const nextLibraryId = stateLibraries[newIndex].id;

      setSelectedLibraryId(nextLibraryId);
      clearSelectedContentIdInStores();

      requestAnimationFrame(() => {
        const libraryButton = document.querySelector(
          `[data-library-item="${nextLibraryId}"]`
        ) as HTMLElement | null;
        libraryButton?.focus();
      });
    }
  }, [
    handleEscapeKey,
    setSelectedLibraryId,
    openCreateLibraryModal,
    openCreateContentModal,
  ]);

  useGlobalKeydown(handleGlobalKeyDown, { priority: 10 });

  // ========================================================================
  // Render
  // ========================================================================

  if (isLoading || isDataLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <LoadingState type="spinner" message={dataLoadError ? `Error: ${dataLoadError}` : "Loading..."} />
      </div>
    );
  }

  // Calculate content list height
  // Removed fixed calculation, now using state

  return (
    <LibraryDndContext
      libraries={libraries}
      contents={contents}
      onMoveContent={handleMoveContent}
      onMoveError={(message) => showAppNotice(message, "error")}
      onReorderLibraries={handleReorderLibraries}
      onReorderContent={handleReorderContent}
    >
      <div className="h-screen flex flex-col bg-background overflow-hidden relative">
        {/* Navigation bar */}
        <NavBar
          theme={theme}
          windowBehavior={windowBehavior}
          autoAppendComboSpace={autoAppendComboSpace}
          directInsertEnabled={directInsertEnabled}
          contentItemTooltipEnabled={contentItemTooltipEnabled}
          isPremium={isPremium}
          onThemeChange={handleThemeChange}
          onWindowBehaviorChange={handleWindowBehaviorChange}
          onToggleAutoAppendComboSpace={() => setAutoAppendComboSpace(!autoAppendComboSpace)}
          onToggleDirectInsert={handleDirectInsertToggle}
          onToggleContentItemTooltip={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
          onUserGuideClick={handleOpenUserGuide}
          onLicenseClick={openLicenseManager}
          onOpenSettings={openSettingsCenter}
        />

        {/* Main content area */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Library list - horizontal scroll */}
          <div className="px-4 py-3 border-b border-border/20 bg-surface">
            <LibraryList
              libraries={libraryListData}
              selectedLibraryId={selectedLibraryId?.toString() || ""}
              onSelectLibrary={handleSelectLibrary}
              onReorder={handleReorderLibraries}
              onCreateLibrary={openCreateLibraryModal}
              onLibraryContextMenu={handleLibraryContextMenu}
              onRenameLibrary={handleRenameLibraryClick}
              onDeleteLibrary={handleDeleteLibraryClick}
            />
          </div>

          <SearchPanel
            query={searchQuery}
            onQueryChange={setSearchQuery}
            scope={searchScope}
            onScopeChange={setSearchScope}
            contentTypes={searchContentTypes}
            onContentTypesChange={setSearchContentTypes}
            matchDisplayId={searchMatchDisplayId}
            onMatchDisplayIdChange={setSearchMatchDisplayId}
            availableTags={availableSearchTags}
            selectedTags={selectedSearchTags}
            onToggleTag={handleToggleSearchTag}
            onClearTags={handleClearSearchTags}
            isSearchActive={isSearchActive}
            resultCount={searchResults.length}
          />

          {/* Content list area */}
          <div
            ref={contentListAreaRef}
            data-testid="content-list-area"
            className="flex-1 py-4 pl-4 overflow-hidden relative z-0"
          >
            {libraries.length === 0 ? (
              <EmptyState type="no-libraries" onCreateLibrary={openCreateLibraryModal} />
            ) : isSearchActive ? (
              <Suspense fallback={null}>
                <LazySearchResultsList
                  results={searchResults}
                  selectedContentId={selectedContentId}
                  height={contentListHeight}
                  showContentItemTooltip={contentItemTooltipEnabled}
                  aiEngineConfig={aiEngineConfig}
                  onSelectResult={handleSelectSearchResult}
                />
              </Suspense>
            ) : currentContents.length === 0 ? (
              <EmptyState type="no-contents" />
            ) : (
              <DraggableContentList
                contents={currentContents}
                libraryId={selectedLibraryId || 0}
                aiEngineConfig={aiEngineConfig}
                height={contentListHeight}
                isLoading={dragState.isLoading}
                errorMessage={dragState.errorMessage}
                showContentItemTooltip={contentItemTooltipEnabled}
              />
            )}

            <Suspense fallback={null}>
              {isContentListCalibrationOpen && showContentListCalibrationOverlay && (
                <LazyContentListCalibrationOverlay metrics={contentListCalibrationMetrics} />
              )}
            </Suspense>
          </div>
        </div>

        <FloatingAddContentButton
          isVisible={selectedLibraryId !== null}
          onCreateContent={handleCreateContent}
        />

        <Suspense fallback={null}>
          {isContentListCalibrationOpen && (
            <LazyContentListCalibrationPanel
              targetBottomGap={contentListBottomGapTarget}
              onTargetBottomGapChange={handleContentListBottomGapTargetChange}
              onReset={handleResetContentListCalibration}
              showOverlay={showContentListCalibrationOverlay}
              onToggleOverlay={setShowContentListCalibrationOverlay}
              metrics={contentListCalibrationMetrics}
            />
          )}
        </Suspense>

        {/* Modals */}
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
              directInsertEnabled={directInsertEnabled}
              onToggleDirectInsert={handleDirectInsertToggle}
              insertDiagnostics={insertDiagnostics}
              contentItemTooltipEnabled={contentItemTooltipEnabled}
              onToggleContentItemTooltip={() => setContentItemTooltipEnabled(!contentItemTooltipEnabled)}
              theme={theme}
              onThemeChange={handleThemeChange}
              onOpenImportExportWizard={openImportExportWizard}
              onOpenUserGuide={handleOpenUserGuide}
              onOpenLicenseManager={openLicenseManager}
              isPremium={isPremium}
              aiEngineConfig={aiEngineConfig}
              onAiEngineConfigChange={handleAiEngineConfigChange}
              onValidateAiProvider={handleValidateAiProvider}
            />
          )}

          {isLicenseManagerOpen && (
            <LicenseManager onClose={closeLicenseManager} />
          )}

          {isUserGuideModalOpen && (
            <LazyUserGuideModal
              isOpen={isUserGuideModalOpen}
              onClose={handleUserGuideModalClose}
              onCreateLibrary={openCreateLibraryModal}
              defaultHideOnStartup={hideUserGuideOnStartup}
            />
          )}

          {/* Library management modals */}
          {isCreateLibraryModalOpen && (
            <LazyCreateLibraryModal
              isOpen={isCreateLibraryModalOpen}
              onClose={closeCreateLibraryModal}
              onCreateLibrary={handleCreateLibrary}
              customLibraryCount={customLibraryCount}
              isPremiumUser={isPremium}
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
          {isImportExportWizardOpen && (
            <LazyLibraryImportExportWizardModal
              isOpen={isImportExportWizardOpen}
              onClose={closeImportExportWizard}
              onImportFinished={reloadAllDataAfterImport}
            />
          )}

          {/* Content modals */}
          {isCreateContentModalOpen && <LazyCreateContentModal />}
          {isEditContentModalOpen && <LazyEditContentModal />}
          {isDeleteContentModalOpen && <LazyDeleteContentModal />}
          {isMoveContentModalOpen && (
            <LazyMoveContentModal onMoveContent={handleMoveContent} />
          )}
          {isTemplateVariablesModalOpen && <LazyTemplateVariablesModal />}
          {isLongTextEditModalOpen && <LazyLongTextEditModal />}
        </Suspense>

        {/* Quick Insert input indicator */}
        <InputIndicator
          locateResult={quickInsertResult}
          contents={contents}
        />

        {/* Combo insert indicator */}
        <ComboIndicator {...comboIndicatorData} />

        <NotificationCenter />
      </div>
    </LibraryDndContext>
  );
};

export default App;
