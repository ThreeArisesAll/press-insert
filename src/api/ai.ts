import { invoke } from "@tauri-apps/api/core";
import type {
  AiEngineConfig,
  AiProviderConfig,
  AiTaskInput,
  AiTaskProviderConfig,
  AiStartTaskResult,
  AiValidateProviderResult,
} from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

export function toTaskProviderConfig(provider: AiProviderConfig): AiTaskProviderConfig {
  return {
    provider_type: provider.provider_type,
    api_base_url: provider.api_base_url,
    api_key: provider.api_key,
    model: provider.model,
    max_tokens: provider.max_tokens,
    temperature: provider.temperature,
    timeout_ms: provider.timeout_ms,
    instance_id: provider.id,
  };
}

function mergeKeyed<T extends Record<string, object>>(
  defaults: T,
  parsed: { [K in keyof T]?: Partial<T[K]> } | undefined,
): T {
  return Object.fromEntries(
    (Object.keys(defaults) as (keyof T)[]).map((key) => [key, { ...defaults[key], ...(parsed?.[key] ?? {}) }]),
  ) as unknown as T;
}

export async function getAiEngineConfig(): Promise<AiEngineConfig> {
  const raw = await invoke<string | null>("get_ai_engine_config");
  if (!raw || !raw.trim()) {
    return DEFAULT_AI_ENGINE_CONFIG;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<AiEngineConfig>;

    return {
      ...DEFAULT_AI_ENGINE_CONFIG,
      ...parsed,
      bindings: mergeKeyed(DEFAULT_AI_ENGINE_CONFIG.bindings, parsed.bindings),
      function_params: mergeKeyed(DEFAULT_AI_ENGINE_CONFIG.function_params, parsed.function_params),
      providers: Array.isArray(parsed.providers) ? parsed.providers : [],
      custom_functions:
        Array.isArray(parsed.custom_functions) ?
          parsed.custom_functions.map((customAction) => ({
            ...customAction,
            variable_defaults:
              customAction?.variable_defaults && typeof customAction.variable_defaults === "object" ?
                customAction.variable_defaults
              : {},
          }))
        : [],
      version: 1,
    };
  } catch (error) {
    throw new Error("AI engine config contains invalid JSON", { cause: error });
  }
}

export async function setAiEngineConfig(config: AiEngineConfig): Promise<void> {
  return invoke<void>("set_ai_engine_config", { input: { raw_json: JSON.stringify(config) } });
}

export async function startAiTask(input: AiTaskInput): Promise<AiStartTaskResult> {
  return invoke<AiStartTaskResult>("ai_start_task", { input });
}

export async function cancelAiTask(taskId: string): Promise<void> {
  return invoke<void>("ai_cancel_task", { taskId });
}

export async function validateAiProvider(input: AiTaskInput["provider"]): Promise<AiValidateProviderResult> {
  return invoke<AiValidateProviderResult>("ai_validate_provider", { input });
}
