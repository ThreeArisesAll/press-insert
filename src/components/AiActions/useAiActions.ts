import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Event } from "@tauri-apps/api/event";
import { useI18n } from "../../i18n";
import { cancelAiTask, startAiTask } from "../../api";
import type { AiCompletedEvent, AiFailedEvent, AiStreamEvent } from "../../types";
import { hasTauriEventBridge } from "../../utils/tauriEnvironment";
import { blurAllFocusableElements } from "../../utils/domFocus";
import { useNotificationStore } from "../../store/useNotificationStore";
import { useLibraryStore } from "../../store";
import { useTauriEventListener } from "../../hooks/useTauriEventListener";
import {
  MIN_TRIGGER_INTERVAL_MS,
  PANEL_WIDTH_CLASS,
  AI_EVENT_STREAM,
  AI_EVENT_COMPLETED,
  AI_EVENT_FAILED,
  ERROR_CODE_INVALID_CONFIG,
  ERROR_CODE_INVALID_INPUT,
  ERROR_CODE_REQUEST,
  ERROR_CODE_RESULT_ACTION,
  ERROR_CODE_NO_LIBS,
  ERROR_CODE_INVALID_LIB,
} from "./constants";
import { CONTENT_TYPE } from "../../constants/contentType";
import { resolveMenuOptions, resolveOptionProvider, getUnboundProviderMessage } from "./menuOptions";
import {
  extractTemplateVariablesSafe,
  renderTemplateTextSafe,
  resolveCustomPromptPayload,
  customUserTemplateHasInputPlaceholder,
} from "./templates";
import { getFriendlyErrorMessage, resolveSourceText } from "./utils";
import { calculateMenuLayout, calculatePanelLayout, resolveClampedOverlayPosition } from "./layout";
import type { AiFunctionType } from "../../types/ai";
import type {
  OverlayDirection,
  PendingResultAction,
  MenuLayout,
  PanelLayout,
  AiMenuOption,
  AiActionsProps,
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
  const { t } = useI18n();
  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [activeMenuOptionId, setActiveMenuOptionId] = useState<string | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [streamResult, setStreamResult] = useState("");
  const [errorState, setErrorState] = useState<{ code: string; message: string } | null>(null);
  const [pendingResultAction, setPendingResultAction] = useState<PendingResultAction>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [menuDirection, setMenuDirection] = useState<OverlayDirection>("down");
  const [panelDirection, setPanelDirection] = useState<OverlayDirection>("down");
  const [menuLayout, setMenuLayout] = useState<MenuLayout>({ top: 16, left: 16, maxHeight: 136 });
  const [panelLayout, setPanelLayout] = useState<PanelLayout>({ top: 16, left: 16, maxHeight: 420 });
  const [showLibrarySelector, setShowLibrarySelector] = useState(false);
  const [selectedSaveLibraryId, setSelectedSaveLibraryId] = useState<number | null>(null);
  const [activeMenuScrollContainer, setActiveMenuScrollContainer] = useState<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const activeTaskIdRef = useRef<string | null>(null);
  const lastTriggerAtRef = useRef(0);
  const lockedPanelDirectionRef = useRef<OverlayDirection | null>(null);

  const libraries = useLibraryStore((state) => state.libraries);

  const sourceText = useMemo(() => resolveSourceText(content), [content]);
  const menuOptions = useMemo<AiMenuOption[]>(
    () =>
      resolveMenuOptions(aiEngineConfig).map((option) => {
        if (option.kind === "builtin") {
          const builtinLabels: Record<string, string> = {
            translation: t("aiBuiltinFunc.translate"),
            writing_improve: t("aiBuiltinFunc.improveWriting"),
            prompt_optimize: t("aiBuiltinFunc.optimizePrompt"),
            tiktok_script: t("aiBuiltinFunc.tikTokScript"),
            x_post: t("aiBuiltinFunc.xPost"),
          };
          return { ...option, label: builtinLabels[option.functionType] ?? option.label };
        }
        return option;
      }),
    [aiEngineConfig, t],
  );

  const activeMenuOption = useMemo(
    () => menuOptions.find((option) => option.id === activeMenuOptionId) || null,
    [activeMenuOptionId, menuOptions],
  );

  const isOverlayOpen = useMemo(() => isMenuOpen || isPanelOpen, [isMenuOpen, isPanelOpen]);
  const activeFunctionLabel = useMemo(() => activeMenuOption?.label || "AI", [activeMenuOption]);

  const menuButtonClasses = useMemo(
    () => ({
      active:
        "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center gap-2 bg-secondary font-bold text-foreground",
      inactive:
        "w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat flex items-center gap-2 text-foreground/70 hover:bg-primary",
    }),
    [],
  );

  const rootButtonClassName = useMemo(
    () => `${buttonClassName} ${isOverlayOpen ? "bg-surface-variant text-foreground" : ""}`.trim(),
    [buttonClassName, isOverlayOpen],
  );

  const rootContainerClassName = useMemo(() => (isOverlayOpen ? "relative z-50" : "relative"), [isOverlayOpen]);

  const menuContainerClassName = useMemo(
    () =>
      `fixed z-[1200] w-40 overflow-hidden rounded-xl border border-border/20 bg-surface-variant perfect-flat ${
        menuDirection === "down" ? "origin-top-right" : "origin-bottom-right"
      }`,
    [menuDirection],
  );

  const panelContainerClassName = useMemo(
    () =>
      `fixed z-[1200] ${PANEL_WIDTH_CLASS} overflow-y-auto rounded-xl border border-border/20 bg-surface-variant p-3 scrollbar-hide ${
        panelDirection === "down" ? "origin-top-right" : "origin-bottom-right"
      }`,
    [panelDirection],
  );

  const panelContainerStyle = useMemo<React.CSSProperties>(
    () => ({ top: `${panelLayout.top}px`, left: `${panelLayout.left}px`, maxHeight: `${panelLayout.maxHeight}px` }),
    [panelLayout.left, panelLayout.maxHeight, panelLayout.top],
  );

  const menuContainerStyle = useMemo<React.CSSProperties>(
    () => ({ top: `${menuLayout.top}px`, left: `${menuLayout.left}px`, maxHeight: `${menuLayout.maxHeight}px` }),
    [menuLayout.left, menuLayout.maxHeight, menuLayout.top],
  );

  useEffect(() => {
    activeTaskIdRef.current = activeTaskId;
  }, [activeTaskId]);

  const handleMenuRef = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
  }, []);

  const handleMenuScrollContainerRef = useCallback((node: HTMLDivElement | null) => {
    setActiveMenuScrollContainer((previous) => (previous === node ? previous : node));
  }, []);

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
      if (!target) return;

      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;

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
    if (isMenuOpen || !menuRef.current) {
      return;
    }
    blurAllFocusableElements(menuRef.current);
  }, [isMenuOpen]);

  useEffect(() => {
    if (isPanelOpen || !panelRef.current) {
      return;
    }
    blurAllFocusableElements(panelRef.current);
  }, [isPanelOpen]);

  useEffect(() => {
    if (!isMenuOpen && !isPanelOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (isPanelOpen) {
          setIsPanelOpen(false);
        } else if (isMenuOpen) {
          setIsMenuOpen(false);
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMenuOpen, isPanelOpen]);

  const aiListenerEnabled = hasTauriEventBridge();
  const handleAiStreamEvent = useCallback((event: Event<AiStreamEvent>) => {
    if (event.payload.task_id !== activeTaskIdRef.current) {
      return;
    }

    if (event.payload.accumulated) {
      setStreamResult(event.payload.accumulated);
    } else if (event.payload.delta) {
      setStreamResult((previous) => previous + event.payload.delta);
    }
  }, []);

  const handleAiCompletedEvent = useCallback((event: Event<AiCompletedEvent>) => {
    if (event.payload.task_id !== activeTaskIdRef.current) {
      return;
    }

    setIsStreaming(false);
    setStreamResult(event.payload.result_text || "");
    setActiveTaskId(null);
  }, []);

  const handleAiFailedEvent = useCallback((event: Event<AiFailedEvent>) => {
    if (event.payload.task_id !== activeTaskIdRef.current) {
      return;
    }

    setIsStreaming(false);
    setActiveTaskId(null);
    setErrorState({
      code: event.payload.code,
      message: getFriendlyErrorMessage(event.payload.code, event.payload.message),
    });
  }, []);

  const handleAiListenerError = useCallback((error: unknown) => {
    console.error("[AiActions] Failed to register ai listeners:", error);
  }, []);

  useTauriEventListener<AiStreamEvent>(AI_EVENT_STREAM, handleAiStreamEvent, {
    enabled: aiListenerEnabled,
    onError: handleAiListenerError,
  });
  useTauriEventListener<AiCompletedEvent>(AI_EVENT_COMPLETED, handleAiCompletedEvent, {
    enabled: aiListenerEnabled,
    onError: handleAiListenerError,
  });
  useTauriEventListener<AiFailedEvent>(AI_EVENT_FAILED, handleAiFailedEvent, {
    enabled: aiListenerEnabled,
    onError: handleAiListenerError,
  });

  useEffect(() => {
    return () => {
      if (!activeTaskIdRef.current) {
        return;
      }
      void cancelAiTask(activeTaskIdRef.current).catch(() => {});
    };
  }, []);

  const getViewportHeight = useCallback(() => window.innerHeight || document.documentElement.clientHeight || 0, []);
  const getViewportWidth = useCallback(() => window.innerWidth || document.documentElement.clientWidth || 0, []);

  const updateMenuDirection = useCallback(() => {
    if (!rootRef.current) {
      return;
    }

    const triggerRect = rootRef.current.getBoundingClientRect();
    const { direction, layout } = calculateMenuLayout(
      triggerRect,
      menuRef.current,
      getViewportHeight(),
      getViewportWidth(),
    );
    setMenuDirection(direction);
    setMenuLayout(layout);
  }, [getViewportHeight, getViewportWidth]);

  const updatePanelDirection = useCallback(
    (options?: { allowFlip?: boolean }) => {
      if (!rootRef.current) {
        return;
      }

      const triggerRect = rootRef.current.getBoundingClientRect();
      const { direction, layout, shouldLockDirection } = calculatePanelLayout(
        triggerRect,
        panelRef.current,
        getViewportHeight(),
        getViewportWidth(),
        lockedPanelDirectionRef.current,
        options?.allowFlip ?? false,
      );

      if (shouldLockDirection) {
        lockedPanelDirectionRef.current = direction;
      }
      setPanelDirection(direction);
      setPanelLayout(layout);
    },
    [getViewportHeight, getViewportWidth],
  );

  useEffect(() => {
    if (isPanelOpen) {
      return;
    }
    lockedPanelDirectionRef.current = null;
  }, [isPanelOpen]);

  useLayoutEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    let rafId1: number | null = null;
    let rafId2: number | null = null;

    rafId1 = requestAnimationFrame(() => {
      rafId2 = requestAnimationFrame(() => {
        updateMenuDirection();
      });
    });

    const handleReposition = () => {
      updateMenuDirection();
    };

    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    let resizeObserver: ResizeObserver | null = null;
    if (menuRef.current) {
      resizeObserver = new ResizeObserver(() => {
        updateMenuDirection();
      });
      resizeObserver.observe(menuRef.current);
    }

    return () => {
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      resizeObserver?.disconnect();
    };
  }, [isMenuOpen, updateMenuDirection]);

  useEffect(() => {
    if (!isMenuOpen || !menuRef.current) {
      return;
    }

    const menuRect = menuRef.current.getBoundingClientRect();
    const nextPosition = resolveClampedOverlayPosition(
      menuRect.left,
      menuRect.top,
      menuRect.width || 160,
      menuRect.height || 136,
      getViewportWidth(),
      getViewportHeight(),
    );

    setMenuLayout((previous) => {
      if (previous.left === nextPosition.left && previous.top === nextPosition.top) {
        return previous;
      }

      return { ...previous, left: nextPosition.left, top: nextPosition.top };
    });
  }, [getViewportHeight, getViewportWidth, isMenuOpen, menuLayout.left, menuLayout.maxHeight, menuLayout.top]);

  useLayoutEffect(() => {
    if (!isPanelOpen) {
      return;
    }

    let rafId1: number | null = null;
    let rafId2: number | null = null;

    rafId1 = requestAnimationFrame(() => {
      rafId2 = requestAnimationFrame(() => {
        updatePanelDirection({ allowFlip: false });
      });
    });

    const handleReposition = () => {
      updatePanelDirection({ allowFlip: true });
    };

    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    let resizeObserver: ResizeObserver | null = null;
    if (panelRef.current) {
      resizeObserver = new ResizeObserver(() => {
        updatePanelDirection({ allowFlip: false });
      });
      resizeObserver.observe(panelRef.current);
    }

    return () => {
      if (rafId1 !== null) cancelAnimationFrame(rafId1);
      if (rafId2 !== null) cancelAnimationFrame(rafId2);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      resizeObserver?.disconnect();
    };
  }, [isPanelOpen, updatePanelDirection]);

  const openPanelForOption = useCallback((option: AiMenuOption) => {
    setActiveMenuOptionId(option.id);
    setIsPanelOpen(true);
    setIsMenuOpen(false);
    setShowLibrarySelector(false);
    setSelectedSaveLibraryId(null);
  }, []);

  const runAiTask = useCallback(
    async (option: AiMenuOption, options?: { bypassTriggerInterval?: boolean }) => {
      if (isStreaming) {
        return;
      }

      if (!options?.bypassTriggerInterval) {
        const now = Date.now();
        if (now - lastTriggerAtRef.current < MIN_TRIGGER_INTERVAL_MS) {
          return;
        }
        lastTriggerAtRef.current = now;
      }

      const showTaskError = (code: string, message: string, notify = true): void => {
        openPanelForOption(option);
        setErrorState({ code, message });
        if (notify) {
          enqueueNotification({ type: "error", message });
        }
      };

      const provider = resolveOptionProvider(aiEngineConfig, option);
      if (!provider) {
        showTaskError(ERROR_CODE_INVALID_CONFIG, getUnboundProviderMessage(option));
        return;
      }

      if (content.content_type !== CONTENT_TYPE.TEXT && !(content.note_text || "").trim()) {
        showTaskError(
          ERROR_CODE_INVALID_INPUT,
          "Content note is empty. Please fill in the note text before using AI features.",
        );
        return;
      }

      if (!sourceText.trim()) {
        showTaskError(ERROR_CODE_INVALID_INPUT, "No processable text found.");
        return;
      }

      try {
        let functionType: AiFunctionType | "custom";
        let customPrompt: { system_prompt: string; user_prompt: string } | null = null;

        if (option.kind === "custom") {
          functionType = "custom";
          const userTemplate = option.config.user_prompt_template.trim();
          if (!userTemplate) {
            showTaskError(
              ERROR_CODE_INVALID_CONFIG,
              "Custom user prompt is empty. Please update the custom function template.",
            );
            return;
          }

          const hasInputPlaceholder = await customUserTemplateHasInputPlaceholder(option.config);
          if (!hasInputPlaceholder) {
            showTaskError(
              ERROR_CODE_INVALID_CONFIG,
              "Custom user prompt must include {{input}}. Please update the custom function template.",
            );
            return;
          }

          customPrompt = await resolveCustomPromptPayload(option.config, sourceText);
          if (!customPrompt) {
            showTaskError(ERROR_CODE_INVALID_INPUT, "Template variable input was canceled.");
            return;
          }
        } else {
          functionType = option.functionType;
        }

        openPanelForOption(option);
        setIsStreaming(true);
        setStreamResult("");
        setErrorState(null);

        const started = await startAiTask({
          function_type: functionType,
          input_text: sourceText,
          provider: {
            provider_type: provider.provider_type,
            api_base_url: provider.api_base_url,
            api_key: provider.api_key,
            model: provider.model,
            max_tokens: provider.max_tokens,
            temperature: provider.temperature,
            timeout_ms: provider.timeout_ms,
            instance_id: provider.id,
          },
          function_params: aiEngineConfig.function_params,
          custom_prompt: customPrompt,
        });

        setActiveTaskId(started.task_id);
      } catch (error) {
        openPanelForOption(option);
        const message = error instanceof Error ? error.message : String(error);
        setIsStreaming(false);
        setActiveTaskId(null);
        setErrorState({ code: ERROR_CODE_REQUEST, message });
      }
    },
    [
      aiEngineConfig,
      content.content_type,
      content.note_text,
      enqueueNotification,
      isStreaming,
      openPanelForOption,
      sourceText,
    ],
  );

  const cancelLibrarySelector = useCallback(() => {
    setShowLibrarySelector(false);
    setSelectedSaveLibraryId(null);
  }, []);

  const isSelectedLibraryValid = useCallback((): boolean => {
    if (!selectedSaveLibraryId) return false;
    return libraries.some((lib) => lib.id === selectedSaveLibraryId);
  }, [libraries, selectedSaveLibraryId]);

  const handleSaveAsNewContent = useCallback(async () => {
    if (!showLibrarySelector) {
      if (libraries.length === 0) {
        const message = "No libraries available. Please create a library first.";
        setErrorState({ code: ERROR_CODE_NO_LIBS, message });
        enqueueNotification({ message, type: "error" });
        return;
      }
      const defaultLibraryId =
        libraries.some((lib) => lib.id === content.library_id) ? content.library_id : (libraries[0]?.id ?? null);
      setSelectedSaveLibraryId(defaultLibraryId);
      setShowLibrarySelector(true);
      return;
    }

    const trimmedResult = streamResult.trim();
    if (!trimmedResult) {
      return;
    }

    if (!isSelectedLibraryValid()) {
      const message = "Selected library no longer exists. Please select another library.";
      setErrorState({ code: ERROR_CODE_INVALID_LIB, message });
      const firstValidLibrary = libraries[0]?.id ?? null;
      setSelectedSaveLibraryId(firstValidLibrary);
      return;
    }

    const targetLibraryId = selectedSaveLibraryId ?? content.library_id;

    if (!onSaveAsNewContent) {
      const message = "Save as new content is not available.";
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message });
      enqueueNotification({ message, type: "error" });
      return;
    }

    setErrorState(null);
    setPendingResultAction("save");
    try {
      await onSaveAsNewContent(trimmedResult, targetLibraryId);
      enqueueNotification({ message: "Content saved as a new item.", type: "info" });
      setIsPanelOpen(false);
      setShowLibrarySelector(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message: `Save as New Content failed: ${message}` });
      setShowLibrarySelector(false);
      enqueueNotification({ message, type: "error" });
    } finally {
      setPendingResultAction(null);
    }
  }, [
    content.library_id,
    enqueueNotification,
    onSaveAsNewContent,
    selectedSaveLibraryId,
    showLibrarySelector,
    streamResult,
    libraries,
    isSelectedLibraryValid,
  ]);

  const handleApplyResult = useCallback(async () => {
    const trimmedResult = streamResult.trim();
    if (!trimmedResult || pendingResultAction !== null) {
      return;
    }

    setErrorState(null);
    setPendingResultAction("apply");
    try {
      await onApplyResult(content.id, trimmedResult);
      enqueueNotification({ message: "AI result applied.", type: "info" });
      setIsPanelOpen(false);
      setShowLibrarySelector(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message: `Apply failed: ${message}` });
      enqueueNotification({ message, type: "error" });
    } finally {
      setPendingResultAction(null);
    }
  }, [content.id, enqueueNotification, onApplyResult, pendingResultAction, streamResult]);

  const handleRetry = useCallback(async () => {
    if (!activeMenuOption) {
      return;
    }
    await runAiTask(activeMenuOption, { bypassTriggerInterval: true });
  }, [activeMenuOption, runAiTask]);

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
