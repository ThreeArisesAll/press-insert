import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Event } from "@tauri-apps/api/event";
import { useI18n } from "../i18n";
import {
  cancelAiTask,
  extractTemplateVariables as extractTemplateVariablesApi,
  renderTemplateText as renderTemplateTextApi,
  startAiTask,
} from "../api/tauri";
import { MoreContentIndicator, TopContentIndicator } from "./ScrollEdgeIndicators";
import { Tooltip } from "./Tooltip";
import type {
  AiCompletedEvent,
  CustomAiFunctionConfig,
  AiEngineConfig,
  AiFailedEvent,
  AiFunctionType,
  AiProviderConfig,
  AiStreamEvent,
  Content,
} from "../types";
import { hasTauriEventBridge } from "../utils/tauriEnvironment";
import { useNotificationStore } from "../store/useNotificationStore";
import { useTemplateVariablesStore } from "../store/useTemplateVariablesStore";
import {
  PromptOptimizeIcon,
  SocialPostIcon,
  Sparkles,
  TikTokScriptIcon,
  TranslationIcon,
  WritingImproveIcon,
} from "./icons";
import { useLibraryStore } from "../store/useContentStore";
import { useTauriEventListener } from "../hooks/useTauriEventListener";

type BuiltinAiMenuOption = {
  id: string;
  kind: "builtin";
  functionType: AiFunctionType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconTestId: string;
};

type CustomAiMenuOption = {
  id: string;
  kind: "custom";
  config: CustomAiFunctionConfig;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconTestId: string;
};

type AiMenuOption = BuiltinAiMenuOption | CustomAiMenuOption;

const BUILTIN_AI_MENU_OPTIONS: BuiltinAiMenuOption[] = [
  {
    id: "builtin:translation",
    kind: "builtin",
    functionType: "translation",
    label: "Translation",
    icon: TranslationIcon,
    iconTestId: "content-item-ai-menu-icon-translation",
  },
  {
    id: "builtin:writing_improve",
    kind: "builtin",
    functionType: "writing_improve",
    label: "Improve Writing",
    icon: WritingImproveIcon,
    iconTestId: "content-item-ai-menu-icon-writing-improve",
  },
  {
    id: "builtin:prompt_optimize",
    kind: "builtin",
    functionType: "prompt_optimize",
    label: "Optimize Prompt",
    icon: PromptOptimizeIcon,
    iconTestId: "content-item-ai-menu-icon-prompt-optimize",
  },
  {
    id: "builtin:tiktok_script",
    kind: "builtin",
    functionType: "tiktok_script",
    label: "TikTok Script",
    icon: TikTokScriptIcon,
    iconTestId: "content-item-ai-menu-icon-tiktok-script",
  },
  {
    id: "builtin:x_post",
    kind: "builtin",
    functionType: "x_post",
    label: "X Post",
    icon: SocialPostIcon,
    iconTestId: "content-item-ai-menu-icon-x-post",
  },
];

const MIN_TRIGGER_INTERVAL_MS = 400;
const PANEL_WIDTH_CLASS = "w-[28rem] max-w-[min(28rem,calc(100vw-2rem))]";
const OVERLAY_GAP_PX = 0;
const PANEL_VIEWPORT_MARGIN_PX = 16;
const MENU_MIN_VISIBLE_HEIGHT_PX = 96;
const PANEL_MIN_VISIBLE_HEIGHT_PX = 180;
const PANEL_DIRECTION_SWITCH_THRESHOLD_PX = 48;
const MENU_FALLBACK_HEIGHT_PX = 136;
const PANEL_FALLBACK_HEIGHT_PX = 420;
const MENU_FALLBACK_WIDTH_PX = 160;
const PANEL_FALLBACK_WIDTH_PX = 448;

// Template variable pattern: matches {{variableName}}
const TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

// AI event names
const AI_EVENT_STREAM = "ai://stream";
const AI_EVENT_COMPLETED = "ai://completed";
const AI_EVENT_FAILED = "ai://failed";

// Error codes
const ERROR_CODE_TIMEOUT = "timeout";
const ERROR_CODE_RATE_LIMIT = "rate_limit";
const ERROR_CODE_AUTH = "auth";
const ERROR_CODE_CANCELLED = "cancelled";
const ERROR_CODE_INVALID_CONFIG = "invalid_config";
const ERROR_CODE_INVALID_INPUT = "invalid_input";
const ERROR_CODE_NO_LIBS = "no_libraries";
const ERROR_CODE_INVALID_LIB = "invalid_library";
const ERROR_CODE_RESULT_ACTION = "result_action_error";
const ERROR_CODE_REQUEST = "request_error";

type OverlayDirection = "down" | "up";
type PendingResultAction = "apply" | "save" | null;

interface PanelLayout {
  top: number;
  left: number;
  maxHeight: number;
}

interface MenuLayout {
  top: number;
  left: number;
  maxHeight: number;
}

export interface AiActionsProps {
  content: Content;
  buttonClassName: string;
  aiEngineConfig: AiEngineConfig;
  onApplyResult: (contentId: number, nextValue: string) => Promise<void>;
  onOverlayVisibilityChange?: (open: boolean) => void;
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
}

export interface AiMenuOptionSummary {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface AiActionsHandle {
  runAiActionById: (optionId: string, options?: { bypassTriggerInterval?: boolean }) => boolean;
  closeOverlays: () => void;
}

function resolveMenuOptions(aiEngineConfig: AiEngineConfig): AiMenuOption[] {
  const customOptions: CustomAiMenuOption[] = (aiEngineConfig.custom_functions ?? [])
    .filter((customFunction) => customFunction.enabled)
    .map((customFunction) => ({
      id: `custom:${customFunction.id}`,
      kind: "custom",
      config: customFunction,
      label: customFunction.name.trim() || "Custom Function",
      icon: Sparkles,
      iconTestId: `content-item-ai-menu-icon-custom-${customFunction.id}`,
    }));

  return [...BUILTIN_AI_MENU_OPTIONS, ...customOptions];
}

export function resolveAiMenuOptions(aiEngineConfig: AiEngineConfig): AiMenuOptionSummary[] {
  return resolveMenuOptions(aiEngineConfig).map((option) => ({
    id: option.id,
    label: option.label,
    icon: option.icon,
  }));
}

function getFriendlyErrorMessage(code: string, message: string): string {
  if (code === ERROR_CODE_TIMEOUT) {
    return "Request timed out. Please try again or increase the timeout in settings.";
  }
  if (code === ERROR_CODE_RATE_LIMIT) {
    return "Rate limit reached. Please try again later.";
  }
  if (code === ERROR_CODE_AUTH) {
    return "Authentication failed. Please check your API key and endpoint.";
  }
  if (code === ERROR_CODE_CANCELLED) {
    return "Request canceled.";
  }
  return message || "Request failed. Please try again.";
}

function resolveSourceText(content: Content): string {
  if (content.content_type === "text") {
    return content.text_value || "";
  }
  return content.note_text || "";
}

function resolveBoundProvider(
  config: AiEngineConfig,
  functionType: AiFunctionType
): AiProviderConfig | null {
  return resolveProviderById(config, config.bindings[functionType].instance_id);
}

function resolveCustomBoundProvider(
  config: AiEngineConfig,
  customFunction: CustomAiFunctionConfig
): AiProviderConfig | null {
  return resolveProviderById(config, customFunction.provider_instance_id);
}

function resolveProviderById(
  config: AiEngineConfig,
  providerId: string | null | undefined
): AiProviderConfig | null {
  if (!providerId) {
    return null;
  }
  return config.providers.find((provider) => provider.id === providerId) || null;
}

function resolveOptionProvider(
  config: AiEngineConfig,
  option: AiMenuOption
): AiProviderConfig | null {
  return option.kind === "builtin"
    ? resolveBoundProvider(config, option.functionType)
    : resolveCustomBoundProvider(config, option.config);
}

function getUnboundProviderMessage(option: AiMenuOption): string {
  return option.kind === "custom"
    ? "This custom function is not bound to an LLM. Please bind a provider in AI engine settings."
    : "This built-in function is not bound to an LLM. Please bind a provider in AI engine settings.";
}

function extractTemplateVariablesFallback(template: string): string[] {
  const variables: string[] = [];
  const seen = new Set<string>();

  let match = TEMPLATE_VARIABLE_PATTERN.exec(template);
  while (match) {
    const variable = match[1];
    if (!seen.has(variable)) {
      seen.add(variable);
      variables.push(variable);
    }
    match = TEMPLATE_VARIABLE_PATTERN.exec(template);
  }

  return variables;
}

async function extractTemplateVariablesSafe(template: string): Promise<string[]> {
  try {
    if (typeof extractTemplateVariablesApi === "function") {
      return await extractTemplateVariablesApi(template);
    }
  } catch {
    // fallback to local parser when Tauri bridge is unavailable.
  }

  return extractTemplateVariablesFallback(template);
}

function renderTemplateTextFallback(template: string, values: Record<string, string>): string {
  const missing = new Set<string>();
  const rendered = template.replace(TEMPLATE_VARIABLE_PATTERN, (_token, variableName: string) => {
    if (!(variableName in values)) {
      missing.add(variableName);
      return "";
    }
    return values[variableName]?.trim() ?? "";
  });

  if (missing.size > 0) {
    throw new Error(`Missing template values for: ${Array.from(missing).join(", ")}`);
  }

  return rendered;
}

async function renderTemplateTextSafe(
  template: string,
  values: Record<string, string>
): Promise<string> {
  try {
    if (typeof renderTemplateTextApi === "function") {
      return await renderTemplateTextApi(template, values);
    }
  } catch {
    // fallback to local renderer when Tauri bridge is unavailable.
  }

  return renderTemplateTextFallback(template, values);
}

async function resolveCustomPromptPayload(
  customFunction: CustomAiFunctionConfig,
  sourceText: string
): Promise<{ system_prompt: string; user_prompt: string } | null> {
  const systemTemplate =
    customFunction.system_prompt_template.trim() || "You are a helpful assistant.";
  const userTemplate = customFunction.user_prompt_template.trim();

  if (!userTemplate) {
    return {
      system_prompt: systemTemplate,
      user_prompt: "",
    };
  }

  const [systemVariables, userVariables] = await Promise.all([
    extractTemplateVariablesSafe(systemTemplate),
    extractTemplateVariablesSafe(userTemplate),
  ]);

  const allVariables = Array.from(new Set([...systemVariables, ...userVariables]));
  const requiredVariables = allVariables.filter((variable) => variable !== "input");
  const defaultVariables = Object.entries(customFunction.variable_defaults ?? {}).reduce<
    Record<string, string>
  >((accumulator, [key, value]) => {
    const normalizedKey = key.trim();
    const normalizedValue = value.trim();
    if (!normalizedKey || !normalizedValue || normalizedKey === "input") {
      return accumulator;
    }
    accumulator[normalizedKey] = normalizedValue;
    return accumulator;
  }, {});
  const values: Record<string, string> = {
    ...defaultVariables,
    input: sourceText,
  };
  const missingVariables = requiredVariables.filter((variable) => !values[variable]?.trim());

  if (missingVariables.length > 0) {
    const provided = await useTemplateVariablesStore.getState().requestVariables(missingVariables);
    if (!provided) {
      return null;
    }
    Object.assign(values, provided);
  }

  const [systemPrompt, userPrompt] = await Promise.all([
    renderTemplateTextSafe(systemTemplate, values),
    renderTemplateTextSafe(userTemplate, values),
  ]);

  return {
    system_prompt: systemPrompt.trim(),
    user_prompt: userPrompt.trim(),
  };
}

async function customUserTemplateHasInputPlaceholder(
  customFunction: CustomAiFunctionConfig
): Promise<boolean> {
  const userVariables = await extractTemplateVariablesSafe(
    customFunction.user_prompt_template.trim()
  );
  return userVariables.includes("input");
}

export function resolveOverlayDirection(
  triggerRect: Pick<DOMRect, "top" | "bottom">,
  overlayHeight: number,
  viewportHeight: number
): OverlayDirection {
  const requiredSpace = overlayHeight + OVERLAY_GAP_PX;
  const spaceBelow = viewportHeight - triggerRect.bottom;
  const spaceAbove = triggerRect.top;

  if (spaceBelow >= requiredSpace) {
    return "down";
  }
  if (spaceAbove >= requiredSpace) {
    return "up";
  }
  return spaceBelow >= spaceAbove ? "down" : "up";
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

function resolveClampedOverlayPosition(
  left: number,
  top: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number
): { left: number; top: number } {
  const minLeft = PANEL_VIEWPORT_MARGIN_PX;
  const maxLeft = Math.max(
    PANEL_VIEWPORT_MARGIN_PX,
    viewportWidth - width - PANEL_VIEWPORT_MARGIN_PX
  );
  const minTop = PANEL_VIEWPORT_MARGIN_PX;
  const maxTop = Math.max(
    PANEL_VIEWPORT_MARGIN_PX,
    viewportHeight - height - PANEL_VIEWPORT_MARGIN_PX
  );

  return {
    left: clamp(left, minLeft, maxLeft),
    top: clamp(top, minTop, maxTop),
  };
}

function resolveBoundedOverlayMaxHeight(
  availableHeight: number,
  viewportHeight: number,
  minimumPreferredHeight: number
): number {
  const viewportBound = Math.max(0, viewportHeight - PANEL_VIEWPORT_MARGIN_PX * 2);
  const preferredHeight = Math.max(minimumPreferredHeight, availableHeight);
  return Math.min(preferredHeight, viewportBound);
}

export const AiActions = React.forwardRef<AiActionsHandle, AiActionsProps>(function AiActions(
  {
    content,
    buttonClassName,
    aiEngineConfig,
    onApplyResult,
    onOverlayVisibilityChange,
    onSaveAsNewContent,
  },
  ref
) {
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
  const [menuLayout, setMenuLayout] = useState<MenuLayout>({
    top: PANEL_VIEWPORT_MARGIN_PX,
    left: PANEL_VIEWPORT_MARGIN_PX,
    maxHeight: MENU_FALLBACK_HEIGHT_PX,
  });
  const [panelLayout, setPanelLayout] = useState<PanelLayout>({
    top: PANEL_VIEWPORT_MARGIN_PX,
    left: PANEL_VIEWPORT_MARGIN_PX,
    maxHeight: PANEL_FALLBACK_HEIGHT_PX,
  });
  const [showLibrarySelector, setShowLibrarySelector] = useState(false);
  const [selectedSaveLibraryId, setSelectedSaveLibraryId] = useState<number | null>(null);
  const [activeMenuScrollContainer, setActiveMenuScrollContainer] = useState<HTMLDivElement | null>(
    null
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const activeTaskIdRef = useRef<string | null>(null);
  const lastTriggerAtRef = useRef(0);
  const lockedPanelDirectionRef = useRef<OverlayDirection | null>(null);

  // Library store access - must be defined before callbacks that depend on it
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
    [aiEngineConfig, t]
  );

  const activeMenuOption = useMemo(
    () => menuOptions.find((option) => option.id === activeMenuOptionId) || null,
    [activeMenuOptionId, menuOptions]
  );

  // Memoize the overlay state to avoid repeated calculations
  const isOverlayOpen = useMemo(() => isMenuOpen || isPanelOpen, [isMenuOpen, isPanelOpen]);

  // Memoize the active function label to avoid repeated array searches
  const activeFunctionLabel = useMemo(() => activeMenuOption?.label || "AI", [activeMenuOption]);

  // Pre-compute menu button classes to avoid repeated template string construction
  const menuButtonClasses = useMemo(
    () => ({
      active:
        "block h-8 w-full bg-secondary px-2 text-left text-xs text-foreground transition-colors duration-200 perfect-flat",
      inactive:
        "block h-8 w-full px-2 text-left text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat",
      first: "rounded-t-sm",
      last: "rounded-b-sm",
    }),
    []
  );

  // Compute the root button className once
  const rootButtonClassName = useMemo(
    () => `${buttonClassName} ${isOverlayOpen ? "bg-surface-variant text-foreground" : ""}`.trim(),
    [buttonClassName, isOverlayOpen]
  );

  // Compute the root container className once
  const rootContainerClassName = useMemo(
    () => (isOverlayOpen ? "relative z-50" : "relative"),
    [isOverlayOpen]
  );

  const menuContainerClassName = useMemo(
    () =>
      `fixed z-[1200] w-40 overflow-hidden rounded-xl border border-border/20 bg-surface-variant ${
        menuDirection === "down" ? "origin-top-right" : "origin-bottom-right"
      }`,
    [menuDirection]
  );

  const panelContainerClassName = useMemo(
    () =>
      `fixed z-[1200] ${PANEL_WIDTH_CLASS} overflow-y-auto rounded-xl border border-border/20 bg-surface-variant p-3 scrollbar-hide ${
        panelDirection === "down" ? "origin-top-right" : "origin-bottom-right"
      }`,
    [panelDirection]
  );

  const panelContainerStyle = useMemo<React.CSSProperties>(
    () => ({
      top: `${panelLayout.top}px`,
      left: `${panelLayout.left}px`,
      maxHeight: `${panelLayout.maxHeight}px`,
    }),
    [panelLayout.left, panelLayout.maxHeight, panelLayout.top]
  );

  const menuContainerStyle = useMemo<React.CSSProperties>(
    () => ({
      top: `${menuLayout.top}px`,
      left: `${menuLayout.left}px`,
      maxHeight: `${menuLayout.maxHeight}px`,
    }),
    [menuLayout.left, menuLayout.maxHeight, menuLayout.top]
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
      void cancelAiTask(activeTaskIdRef.current).catch(() => {
        // ignore cancellation errors during unmount
      });
    };
  }, []);

  const getViewportHeight = () => window.innerHeight || document.documentElement.clientHeight || 0;
  const getViewportWidth = () => window.innerWidth || document.documentElement.clientWidth || 0;

  const updateMenuDirection = useCallback(() => {
    if (!rootRef.current) {
      return;
    }

    const triggerRect = rootRef.current.getBoundingClientRect();
    const menuHeight = menuRef.current?.getBoundingClientRect().height || MENU_FALLBACK_HEIGHT_PX;
    const menuWidth = menuRef.current?.getBoundingClientRect().width || MENU_FALLBACK_WIDTH_PX;
    const viewportHeight = getViewportHeight();
    const viewportWidth = getViewportWidth();
    const nextDirection = resolveOverlayDirection(triggerRect, menuHeight, viewportHeight);
    setMenuDirection(nextDirection);

    const availableBelow = Math.max(
      0,
      viewportHeight - triggerRect.bottom - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX
    );
    const availableAbove = Math.max(0, triggerRect.top - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX);
    const availableHeight = nextDirection === "down" ? availableBelow : availableAbove;
    const maxHeight = resolveBoundedOverlayMaxHeight(
      availableHeight,
      viewportHeight,
      MENU_MIN_VISIBLE_HEIGHT_PX
    );
    const renderedMenuHeight = Math.min(menuHeight, maxHeight);
    const desiredTop =
      nextDirection === "down"
        ? triggerRect.bottom + OVERLAY_GAP_PX
        : triggerRect.top - OVERLAY_GAP_PX - renderedMenuHeight;
    const minTop = PANEL_VIEWPORT_MARGIN_PX;
    const maxTop = Math.max(
      PANEL_VIEWPORT_MARGIN_PX,
      viewportHeight - renderedMenuHeight - PANEL_VIEWPORT_MARGIN_PX
    );
    const top = clamp(desiredTop, minTop, maxTop);

    const desiredLeft = triggerRect.right - menuWidth;
    const minLeft = PANEL_VIEWPORT_MARGIN_PX;
    const maxLeft = Math.max(
      PANEL_VIEWPORT_MARGIN_PX,
      viewportWidth - menuWidth - PANEL_VIEWPORT_MARGIN_PX
    );
    const left = clamp(desiredLeft, minLeft, maxLeft);

    setMenuLayout((previous) => {
      if (previous.top === top && previous.left === left && previous.maxHeight === maxHeight) {
        return previous;
      }

      return {
        top,
        left,
        maxHeight,
      };
    });
  }, [getViewportHeight, getViewportWidth]);

  const updatePanelDirection = useCallback(
    (options?: { allowFlip?: boolean }) => {
      if (!rootRef.current) {
        return;
      }

      const triggerRect = rootRef.current.getBoundingClientRect();
      const panelHeight =
        panelRef.current?.getBoundingClientRect().height || PANEL_FALLBACK_HEIGHT_PX;
      const panelWidth = panelRef.current?.getBoundingClientRect().width || PANEL_FALLBACK_WIDTH_PX;
      const viewportHeight = getViewportHeight();
      const viewportWidth = getViewportWidth();
      const availableBelow = Math.max(
        0,
        viewportHeight - triggerRect.bottom - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX
      );
      const availableAbove = Math.max(
        0,
        triggerRect.top - OVERLAY_GAP_PX - PANEL_VIEWPORT_MARGIN_PX
      );

      let nextDirection =
        lockedPanelDirectionRef.current ||
        resolveOverlayDirection(triggerRect, panelHeight, viewportHeight);

      if (options?.allowFlip && lockedPanelDirectionRef.current) {
        const lockedAvailable = nextDirection === "down" ? availableBelow : availableAbove;
        const alternateDirection: OverlayDirection = nextDirection === "down" ? "up" : "down";
        const alternateAvailable = alternateDirection === "down" ? availableBelow : availableAbove;

        if (
          lockedAvailable < PANEL_MIN_VISIBLE_HEIGHT_PX &&
          alternateAvailable > lockedAvailable + PANEL_DIRECTION_SWITCH_THRESHOLD_PX
        ) {
          nextDirection = alternateDirection;
        }
      }

      lockedPanelDirectionRef.current = nextDirection;
      setPanelDirection(nextDirection);

      const availableHeight = nextDirection === "down" ? availableBelow : availableAbove;
      const maxHeight = resolveBoundedOverlayMaxHeight(
        availableHeight,
        viewportHeight,
        PANEL_MIN_VISIBLE_HEIGHT_PX
      );
      const renderedPanelHeight = Math.min(panelHeight, maxHeight);
      const desiredTop =
        nextDirection === "down"
          ? triggerRect.bottom + OVERLAY_GAP_PX
          : triggerRect.top - OVERLAY_GAP_PX - renderedPanelHeight;
      const minTop = PANEL_VIEWPORT_MARGIN_PX;
      const maxTop = Math.max(
        PANEL_VIEWPORT_MARGIN_PX,
        viewportHeight - renderedPanelHeight - PANEL_VIEWPORT_MARGIN_PX
      );
      const top = clamp(desiredTop, minTop, maxTop);

      const desiredLeft = triggerRect.right - panelWidth;
      const minLeft = PANEL_VIEWPORT_MARGIN_PX;
      const maxLeft = Math.max(
        PANEL_VIEWPORT_MARGIN_PX,
        viewportWidth - panelWidth - PANEL_VIEWPORT_MARGIN_PX
      );
      const left = clamp(desiredLeft, minLeft, maxLeft);

      setPanelLayout((previous) => {
        if (previous.top === top && previous.left === left && previous.maxHeight === maxHeight) {
          return previous;
        }

        return {
          top,
          left,
          maxHeight,
        };
      });
    },
    [getViewportHeight, getViewportWidth]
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

    // Double requestAnimationFrame ensures the browser has completed layout
    // First RAF: Schedule after current render
    // Second RAF: Execute after browser has painted and calculated layout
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

    // Use ResizeObserver to recalculate direction when menu size changes
    // This handles cases where content loads dynamically or affects layout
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
      menuRect.width || MENU_FALLBACK_WIDTH_PX,
      menuRect.height || MENU_FALLBACK_HEIGHT_PX,
      getViewportWidth(),
      getViewportHeight()
    );

    setMenuLayout((previous) => {
      if (previous.left === nextPosition.left && previous.top === nextPosition.top) {
        return previous;
      }

      return {
        ...previous,
        left: nextPosition.left,
        top: nextPosition.top,
      };
    });
  }, [
    getViewportHeight,
    getViewportWidth,
    isMenuOpen,
    menuLayout.left,
    menuLayout.maxHeight,
    menuLayout.top,
  ]);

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

    // Use ResizeObserver to recalculate direction when panel size changes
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
    // Reset library selector when switching between different AI functions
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

      if (content.content_type !== "text" && !(content.note_text || "").trim()) {
        showTaskError(
          ERROR_CODE_INVALID_INPUT,
          "Content note is empty. Please fill in the note text before using AI features."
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
              "Custom user prompt is empty. Please update the custom function template."
            );
            return;
          }

          const hasInputPlaceholder = await customUserTemplateHasInputPlaceholder(option.config);
          if (!hasInputPlaceholder) {
            showTaskError(
              ERROR_CODE_INVALID_CONFIG,
              "Custom user prompt must include {{input}}. Please update the custom function template."
            );
            return;
          }

          customPrompt = await resolveCustomPromptPayload(option.config, sourceText);
          if (!customPrompt) {
            showTaskError(ERROR_CODE_CANCELLED, "Template variable input was canceled.");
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
    ]
  );

  const cancelLibrarySelector = useCallback(() => {
    setShowLibrarySelector(false);
    setSelectedSaveLibraryId(null);
  }, []);

  // Check if selected library still exists in the library list
  const isSelectedLibraryValid = useCallback((): boolean => {
    if (!selectedSaveLibraryId) return false;
    return libraries.some((lib) => lib.id === selectedSaveLibraryId);
  }, [libraries, selectedSaveLibraryId]);

  const handleSaveAsNewContent = useCallback(async () => {
    // If library selector is not shown, show it first
    if (!showLibrarySelector) {
      // Check if there are any libraries to save to
      if (libraries.length === 0) {
        const message = "No libraries available. Please create a library first.";
        setErrorState({ code: ERROR_CODE_NO_LIBS, message });
        enqueueNotification({ message, type: "error" });
        return;
      }
      // Default to content's library if valid, otherwise first library
      const defaultLibraryId = libraries.some((lib) => lib.id === content.library_id)
        ? content.library_id
        : libraries[0]?.id ?? null;
      setSelectedSaveLibraryId(defaultLibraryId);
      setShowLibrarySelector(true);
      return;
    }

    // Library selector is shown, proceed with save
    const trimmedResult = streamResult.trim();
    if (!trimmedResult) {
      return;
    }

    // Verify selected library still exists
    if (!isSelectedLibraryValid()) {
      const message = "Selected library no longer exists. Please select another library.";
      setErrorState({ code: ERROR_CODE_INVALID_LIB, message });
      // Refresh selection to first valid library or null
      const firstValidLibrary = libraries[0]?.id ?? null;
      setSelectedSaveLibraryId(firstValidLibrary);
      return;
    }

    const targetLibraryId = selectedSaveLibraryId ?? content.library_id;

    if (!onSaveAsNewContent) {
      const message = "Save as new content is not available.";
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message });
      enqueueNotification({
        message,
        type: "error",
      });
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
      setErrorState({
        code: "result_action_error",
        message: `Save as New Content failed: ${message}`,
      });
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
      setErrorState({
        code: "result_action_error",
        message: `Apply failed: ${message}`,
      });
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

  useImperativeHandle(
    ref,
    () => ({
      runAiActionById: (optionId, options) => {
        const option = menuOptions.find((candidate) => candidate.id === optionId);
        if (!option) {
          return false;
        }
        void runAiTask(option, {
          bypassTriggerInterval: options?.bypassTriggerInterval ?? true,
        });
        return true;
      },
      closeOverlays: () => {
        setIsMenuOpen(false);
        setIsPanelOpen(false);
        cancelLibrarySelector();
      },
    }),
    [cancelLibrarySelector, menuOptions, runAiTask]
  );

  const triggerButton = (
    <button
      type="button"
      className={rootButtonClassName}
      onClick={(event) => {
        event.stopPropagation();
        setIsMenuOpen((previous) => !previous);
      }}
      aria-haspopup="menu"
      aria-expanded={isMenuOpen}
      aria-label={t("aiActions.title")}
    >
      <span className="flex items-center justify-center">
        <Sparkles className="h-5 w-5" />
      </span>
    </button>
  );

  return (
    <div ref={rootRef} className={rootContainerClassName}>
      {isOverlayOpen ? (
        triggerButton
      ) : (
        <Tooltip content={t("aiActions.title")}>{triggerButton}</Tooltip>
      )}

      {isMenuOpen &&
        createPortal(
          <div
            ref={handleMenuRef}
            data-testid="content-item-ai-menu"
            className={menuContainerClassName}
            style={menuContainerStyle}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div
              ref={handleMenuScrollContainerRef}
              data-testid="content-item-ai-menu-scroll"
              className="overflow-y-auto p-1 scrollbar-hide"
              style={{ maxHeight: `${menuLayout.maxHeight}px` }}
            >
              {menuOptions.map((option, index, array) => {
                const isFirst = index === 0;
                const isLast = index === array.length - 1;
                const isActive = activeMenuOptionId === option.id;
                const baseClass = isActive ? menuButtonClasses.active : menuButtonClasses.inactive;
                const positionClass = isFirst
                  ? menuButtonClasses.first
                  : isLast
                  ? menuButtonClasses.last
                  : "";
                return (
                  <button
                    key={option.id}
                    type="button"
                    className={`${baseClass} ${positionClass}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void runAiTask(option);
                    }}
                  >
                    <span className="flex items-center gap-1">
                      <span data-testid={option.iconTestId} className="shrink-0">
                        <option.icon className="h-4 w-4 shrink-0" />
                      </span>
                      <span className="truncate">{option.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <TopContentIndicator
              scrollContainer={activeMenuScrollContainer}
              isEmpty={menuOptions.length === 0}
              backgroundColor="hsl(var(--surface-variant))"
            />
            <MoreContentIndicator
              scrollContainer={activeMenuScrollContainer}
              isEmpty={menuOptions.length === 0}
              backgroundColor="hsl(var(--surface-variant))"
            />
          </div>,
          document.body
        )}

      {isPanelOpen &&
        createPortal(
          <div
            ref={panelRef}
            data-testid="content-item-ai-panel"
            className={panelContainerClassName}
            style={panelContainerStyle}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">{activeFunctionLabel}</p>
              </div>
              {isStreaming && activeTaskId && (
                <button
                  type="button"
                  className="rounded-sm bg-background px-2 py-1 text-xs font-semibold text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
                  onClick={() => {
                    void cancelAiTask(activeTaskId);
                  }}
                >
                  {t("aiActions.cancel")}
                </button>
              )}
            </div>

            <div className="space-y-2">
              <div className="rounded-xl border border-border/20 bg-background p-3">
                <p className="mb-1 text-xs text-foreground-variant">{t("aiActions.context")}</p>
                <p className="max-h-24 overflow-auto whitespace-pre-wrap text-xs text-foreground scrollbar-hide">
                  {sourceText || "-"}
                </p>
              </div>

              <div className="rounded-xl border border-border/20 bg-background p-3">
                <p className="mb-1 text-xs text-foreground-variant">{t("aiActions.result")}</p>
                {isStreaming && streamResult.length === 0 ? (
                  <p className="text-xs text-foreground-variant">{t("aiActions.processing")}</p>
                ) : (
                  <p className="max-h-32 overflow-auto whitespace-pre-wrap text-xs text-foreground scrollbar-hide">
                    {streamResult || "-"}
                  </p>
                )}
              </div>

              {errorState && (
                <div className="rounded-xl border border-border/20 bg-destructive/10 p-3 text-xs text-destructive">
                  <p>{errorState.message}</p>
                  {errorState.code !== "result_action_error" && (
                    <button
                      type="button"
                      className="mt-2 rounded-sm bg-destructive/20 px-2 py-1 text-xs text-foreground transition-colors duration-200 hover:bg-destructive/40 perfect-flat"
                      onClick={() => {
                        void handleRetry();
                      }}
                      disabled={isStreaming}
                    >
                      {t("common.retry")}
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  className="h-8 rounded-sm bg-background px-3 text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
                  onClick={() => {
                    setIsPanelOpen(false);
                    setIsMenuOpen(false);
                    cancelLibrarySelector();
                  }}
                >
                  {t("common.close")}
                </button>
                {showLibrarySelector ? (
                  <>
                    <select
                      className="h-8 cursor-pointer rounded-sm border border-border/20 bg-background px-2 text-xs text-foreground perfect-flat"
                      value={selectedSaveLibraryId ?? ""}
                      onChange={(e) => {
                        setSelectedSaveLibraryId(e.target.value ? Number(e.target.value) : null);
                      }}
                    >
                      <option value="">Select library...</option>
                      {libraries.map((library) => (
                        <option key={library.id} value={library.id}>
                          {library.library_type === "clipboard"
                            ? t("libraryList.clipboardName")
                            : library.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={`h-8 rounded-sm px-3 text-xs text-foreground transition-colors duration-200 perfect-flat ${
                        !isSelectedLibraryValid() && selectedSaveLibraryId !== null
                          ? "cursor-not-allowed bg-destructive/20 text-destructive"
                          : "bg-primary hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50"
                      }`}
                      onClick={() => {
                        void handleSaveAsNewContent();
                      }}
                      disabled={
                        !selectedSaveLibraryId ||
                        pendingResultAction !== null ||
                        !isSelectedLibraryValid()
                      }
                      title={
                        !isSelectedLibraryValid() && selectedSaveLibraryId !== null
                          ? "Selected library no longer exists"
                          : undefined
                      }
                    >
                      {pendingResultAction === "save" ? "Saving..." : "Confirm Save"}
                    </button>
                    <button
                      type="button"
                      className="h-8 rounded-sm bg-background px-2 text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
                      onClick={cancelLibrarySelector}
                    >
                      {t("common.cancel")}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="h-8 rounded-sm bg-background px-3 text-xs text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat"
                      onClick={() => {
                        void handleSaveAsNewContent();
                      }}
                      disabled={!streamResult.trim() || pendingResultAction !== null}
                    >
                      {pendingResultAction === "save" ? "Saving..." : "Save as New Content"}
                    </button>
                    <button
                      type="button"
                      className="h-8 rounded-sm bg-background px-3 text-xs text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat"
                      onClick={() => {
                        void handleApplyResult();
                      }}
                      disabled={!streamResult.trim() || pendingResultAction !== null}
                    >
                      {pendingResultAction === "apply" ? t("aiActions.applying") : "Apply"}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

AiActions.displayName = "AiActions";

export default AiActions;
