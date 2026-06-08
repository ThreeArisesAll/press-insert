import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Event } from "@tauri-apps/api/event";
import { cancelAiTask, startAiTask } from "../../api";
import type { AiCompletedEvent, AiFailedEvent, AiStreamEvent, AiFunctionType } from "../../types";
import { hasTauriEventBridge } from "../../utils/tauriEnvironment";
import { useNotificationStore } from "../../store/useNotificationStore";
import { useTauriEventListener } from "../../hooks/useTauriEventListener";
import {
  MIN_TRIGGER_INTERVAL_MS,
  ERROR_CODE_INVALID_CONFIG,
  ERROR_CODE_INVALID_INPUT,
  ERROR_CODE_REQUEST,
} from "./constants";
import {
  EVENT_AI_STREAM,
  EVENT_AI_COMPLETED,
  EVENT_AI_FAILED,
} from "../../constants/tauriEvents";
import { CONTENT_TYPE } from "../../constants/contentType";
import { resolveOptionProvider, getUnboundProviderMessage } from "./menuOptions";
import {
  customUserTemplateHasInputPlaceholder,
  resolveCustomPromptPayload,
} from "./templates";
import { getFriendlyErrorMessage, resolveSourceText } from "./utils";
import type { AiMenuOption, AiActionsProps, PendingResultAction } from "./types";

interface UseAiTaskRunnerParams {
  content: AiActionsProps["content"];
  aiEngineConfig: AiActionsProps["aiEngineConfig"];
  menuOptions: AiMenuOption[];
  activeMenuOption: AiMenuOption | null;
  openPanelForOption: (option: AiMenuOption) => void;
}

export interface UseAiTaskRunnerReturn {
  activeTaskId: string | null;
  streamResult: string;
  errorState: { code: string; message: string } | null;
  isStreaming: boolean;
  pendingResultAction: PendingResultAction;
  setPendingResultAction: React.Dispatch<React.SetStateAction<PendingResultAction>>;
  setErrorState: React.Dispatch<React.SetStateAction<{ code: string; message: string } | null>>;
  sourceText: string;
  runAiTask: (option: AiMenuOption, options?: { bypassTriggerInterval?: boolean }) => Promise<void>;
}

export function useAiTaskRunner({
  content,
  aiEngineConfig,
  menuOptions,
  activeMenuOption,
  openPanelForOption,
}: UseAiTaskRunnerParams): UseAiTaskRunnerReturn {
  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [streamResult, setStreamResult] = useState("");
  const [errorState, setErrorState] = useState<{ code: string; message: string } | null>(null);
  const [pendingResultAction, setPendingResultAction] = useState<PendingResultAction>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const activeTaskIdRef = useRef<string | null>(null);
  const lastTriggerAtRef = useRef(0);

  const sourceText = useMemo(() => resolveSourceText(content), [content]);

  // Sync ref with state
  useEffect(() => {
    activeTaskIdRef.current = activeTaskId;
  }, [activeTaskId]);

  // Cancel task on unmount
  useEffect(() => {
    return () => {
      if (!activeTaskIdRef.current) return;
      void cancelAiTask(activeTaskIdRef.current).catch(() => {});
    };
  }, []);

  // Tauri event listeners
  const aiListenerEnabled = hasTauriEventBridge();

  const handleAiStreamEvent = useCallback((event: Event<AiStreamEvent>) => {
    if (event.payload.task_id !== activeTaskIdRef.current) return;
    if (event.payload.accumulated) {
      setStreamResult(event.payload.accumulated);
    } else if (event.payload.delta) {
      setStreamResult((previous) => previous + event.payload.delta);
    }
  }, []);

  const handleAiCompletedEvent = useCallback((event: Event<AiCompletedEvent>) => {
    if (event.payload.task_id !== activeTaskIdRef.current) return;
    setIsStreaming(false);
    setStreamResult(event.payload.result_text || "");
    setActiveTaskId(null);
  }, []);

  const handleAiFailedEvent = useCallback((event: Event<AiFailedEvent>) => {
    if (event.payload.task_id !== activeTaskIdRef.current) return;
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

  useTauriEventListener<AiStreamEvent>(EVENT_AI_STREAM, handleAiStreamEvent, {
    enabled: aiListenerEnabled,
    onError: handleAiListenerError,
  });
  useTauriEventListener<AiCompletedEvent>(EVENT_AI_COMPLETED, handleAiCompletedEvent, {
    enabled: aiListenerEnabled,
    onError: handleAiListenerError,
  });
  useTauriEventListener<AiFailedEvent>(EVENT_AI_FAILED, handleAiFailedEvent, {
    enabled: aiListenerEnabled,
    onError: handleAiListenerError,
  });

  const runAiTask = useCallback(
    async (option: AiMenuOption, options?: { bypassTriggerInterval?: boolean }) => {
      if (isStreaming) return;

      if (!options?.bypassTriggerInterval) {
        const now = Date.now();
        if (now - lastTriggerAtRef.current < MIN_TRIGGER_INTERVAL_MS) return;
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

  return {
    activeTaskId,
    streamResult,
    errorState,
    isStreaming,
    pendingResultAction,
    setPendingResultAction,
    setErrorState,
    sourceText,
    runAiTask,
  };
}
