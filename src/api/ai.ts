/**
 * AI Engine API
 */

import { invoke } from "@tauri-apps/api/core";
import type { AiEngineConfig, AiTaskInput, AiStartTaskResult, AiValidateProviderResult } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

function mergeAiBindings(
  defaults: AiEngineConfig["bindings"],
  parsed: Partial<AiEngineConfig["bindings"]>,
): AiEngineConfig["bindings"] {
  return {
    translation: { ...defaults.translation, ...(parsed.translation ?? {}) },
    writing_improve: { ...defaults.writing_improve, ...(parsed.writing_improve ?? {}) },
    prompt_optimize: { ...defaults.prompt_optimize, ...(parsed.prompt_optimize ?? {}) },
    tiktok_script: { ...defaults.tiktok_script, ...(parsed.tiktok_script ?? {}) },
    x_post: { ...defaults.x_post, ...(parsed.x_post ?? {}) },
  };
}

function mergeAiFunctionParams(
  defaults: AiEngineConfig["function_params"],
  parsed: Partial<AiEngineConfig["function_params"]>,
): AiEngineConfig["function_params"] {
  return {
    translation: { ...defaults.translation, ...(parsed.translation ?? {}) },
    writing_improve: { ...defaults.writing_improve, ...(parsed.writing_improve ?? {}) },
    prompt_optimize: { ...defaults.prompt_optimize, ...(parsed.prompt_optimize ?? {}) },
    tiktok_script: { ...defaults.tiktok_script, ...(parsed.tiktok_script ?? {}) },
    x_post: { ...defaults.x_post, ...(parsed.x_post ?? {}) },
  };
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
      bindings: mergeAiBindings(DEFAULT_AI_ENGINE_CONFIG.bindings, parsed.bindings ?? {}),
      function_params: mergeAiFunctionParams(DEFAULT_AI_ENGINE_CONFIG.function_params, parsed.function_params ?? {}),
      providers: Array.isArray(parsed.providers) ? parsed.providers : [],
      custom_functions:
        Array.isArray(parsed.custom_functions) ?
          parsed.custom_functions.map((customFunction) => ({
            ...customFunction,
            variable_defaults:
              customFunction?.variable_defaults && typeof customFunction.variable_defaults === "object" ?
                customFunction.variable_defaults
              : {},
          }))
        : [],
      version: 1,
    };
  } catch {
    return DEFAULT_AI_ENGINE_CONFIG;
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
