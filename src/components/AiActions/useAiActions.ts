import { useCallback, useEffect, useRef } from "react";
import { useLibraryStore } from "../../store";
import { blurAllFocusableElements } from "../../utils/domFocus";
import { useAiMenuState } from "./useAiMenuState";
import { useAiOverlayLayout } from "./useAiOverlayLayout";
import { useAiTaskRunner } from "./useAiTaskRunner";
import { useAiResultActions } from "./useAiResultActions";
import type {
  AiActionsProps,
  OverlayDirection,
  PendingResultAction,
  MenuLayout,
  PanelLayout,
  AiMenuOption,
} from "./types";

export interface UseAiActionsReturn {
  rootRef: React.RefObject<HTMLDivElement | null>;
  menuRef: React.RefObject<HTMLDivElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
  activeMenuScrollContainer: HTMLDivElement | null;
  activeTaskId: string | null;
  isMenuOpen: boolean;
  setIsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isPanelOpen: boolean;
  setIsPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeMenuOptionId: string | null;
  selectedSaveLibraryId: number | null;
  setSelectedSaveLibraryId: React.Dispatch<React.SetStateAction<number | null>>;
  streamResult: string;
  errorState: { code: string; message: string } | null;
  isStreaming: boolean;
  pendingResultAction: PendingResultAction;
  showLibrarySelector: boolean;
  menuLayout: MenuLayout;
  panelLayout: PanelLayout;
  menuDirection: OverlayDirection;
  panelDirection: OverlayDirection;
  sourceText: string;
  libraries: Array<{ id: number; name: string; library_type?: string }>;
  menuOptions: AiMenuOption[];
  activeMenuOption: AiMenuOption | null;
  isOverlayOpen: boolean;
  activeFunctionLabel: string;
  rootButtonClassName: string;
  rootContainerClassName: string;
  menuContainerClassName: string;
  panelContainerClassName: string;
  menuContainerStyle: React.CSSProperties;
  panelContainerStyle: React.CSSProperties;
  menuButtonClasses: { active: string; inactive: string };
  handleMenuRef: (node: HTMLDivElement | null) => void;
  handleMenuScrollContainerRef: (node: HTMLDivElement | null) => void;
  runAiTask: (option: AiMenuOption, options?: { bypassTriggerInterval?: boolean }) => Promise<void>;
  handleSaveAsNewContent: () => Promise<void>;
  handleApplyResult: () => Promise<void>;
  handleRetry: () => Promise<void>;
  cancelLibrarySelector: () => void;
}

export function useAiActions({
  content,
  buttonClassName,
  aiEngineConfig,
  onApplyResult,
  onOverlayVisibilityChange,
  onSaveAsNewContent,
}: AiActionsProps): UseAiActionsReturn {
  const libraries = useLibraryStore((state) => state.libraries);

  const {
    isMenuOpen,
    setIsMenuOpen,
    isPanelOpen,
    setIsPanelOpen,
    activeMenuOptionId,
    activeMenuOption,
    isOverlayOpen,
    activeFunctionLabel,
    menuOptions,
    openPanelForOption: _openPanelForOption,
  } = useAiMenuState({ content, aiEngineConfig });

  const {
    activeTaskId,
    streamResult,
    errorState,
    isStreaming,
    pendingResultAction,
    setPendingResultAction,
    setErrorState,
    sourceText,
    runAiTask,
  } = useAiTaskRunner({
    content,
    aiEngineConfig,
    menuOptions,
    activeMenuOption,
    openPanelForOption: _openPanelForOption,
  });

  const {
    showLibrarySelector,
    selectedSaveLibraryId,
    setSelectedSaveLibraryId,
    handleApplyResult,
    handleSaveAsNewContent,
    handleRetry,
    cancelLibrarySelector,
  } = useAiResultActions({
    streamResult,
    content,
    activeMenuOption,
    pendingResultAction,
    setPendingResultAction,
    setErrorState,
    setIsPanelOpen,
    onApplyResult,
    onSaveAsNewContent,
    runAiTask,
  });

  const {
    rootRef,
    menuRef,
    panelRef,
    activeMenuScrollContainer,
    menuDirection,
    panelDirection,
    menuLayout,
    panelLayout,
    menuButtonClasses,
    rootButtonClassName,
    rootContainerClassName,
    menuContainerClassName,
    panelContainerClassName,
    menuContainerStyle,
    panelContainerStyle,
    handleMenuRef,
    handleMenuScrollContainerRef,
  } = useAiOverlayLayout({ isMenuOpen, isPanelOpen, activeMenuOptionId, buttonClassName, isOverlayOpen });

  useEffect(() => {
    onOverlayVisibilityChange?.(isOverlayOpen);
  }, [isOverlayOpen, onOverlayVisibilityChange]);
  useEffect(() => {
    return () => {
      onOverlayVisibilityChange?.(false);
    };
  }, [onOverlayVisibilityChange]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (
        !target ||
        rootRef.current?.contains(target) ||
        menuRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      )
        return;
      setIsMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, []);

  useEffect(() => {
    if (isPanelOpen || !panelRef.current) return;
    blurAllFocusableElements(panelRef.current);
  }, [isPanelOpen]);
  useEffect(() => {
    if (isMenuOpen || !menuRef.current) return;
    blurAllFocusableElements(menuRef.current);
  }, [isMenuOpen]);

  useEffect(() => {
    if (!isMenuOpen && !isPanelOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (isPanelOpen) setIsPanelOpen(false);
      else if (isMenuOpen) setIsMenuOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isMenuOpen, isPanelOpen]);

  const prevActiveMenuOptionId = useRef<string | null>(null);
  useEffect(() => {
    if (prevActiveMenuOptionId.current !== null && activeMenuOptionId !== prevActiveMenuOptionId.current)
      cancelLibrarySelector();
    prevActiveMenuOptionId.current = activeMenuOptionId;
  }, [activeMenuOptionId, cancelLibrarySelector]);

  return {
    rootRef,
    menuRef,
    panelRef,
    activeMenuScrollContainer,
    activeTaskId,
    isMenuOpen,
    setIsMenuOpen,
    isPanelOpen,
    setIsPanelOpen,
    activeMenuOptionId,
    selectedSaveLibraryId,
    setSelectedSaveLibraryId,
    streamResult,
    errorState,
    isStreaming,
    pendingResultAction,
    showLibrarySelector,
    menuLayout,
    panelLayout,
    menuDirection,
    panelDirection,
    sourceText,
    libraries,
    menuOptions,
    activeMenuOption,
    isOverlayOpen,
    activeFunctionLabel,
    rootButtonClassName,
    rootContainerClassName,
    menuContainerClassName,
    panelContainerClassName,
    menuContainerStyle,
    panelContainerStyle,
    menuButtonClasses,
    handleMenuRef,
    handleMenuScrollContainerRef,
    runAiTask,
    handleSaveAsNewContent,
    handleApplyResult,
    handleRetry,
    cancelLibrarySelector,
  };
}
