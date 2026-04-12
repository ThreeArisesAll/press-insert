export type AiProviderType =
  | "openai"
  | "anthropic"
  | "openrouter"
  | "ollama"
  | "custom";

export type AiFunctionType =
  | "translation"
  | "writing_improve"
  | "prompt_optimize"
  | "tiktok_script"
  | "x_post";

export interface CustomAiFunctionConfig {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  provider_instance_id: string | null;
  system_prompt_template: string;
  user_prompt_template: string;
  variable_defaults?: Record<string, string>;
}

export interface AiProviderConfig {
  id: string;
  name: string;
  provider_type: AiProviderType;
  api_base_url: string;
  // Runtime contract still exposes the key for editing and request dispatch,
  // but desktop persistence stores it outside the generic settings blob.
  api_key: string;
  model: string;
  max_tokens: number;
  temperature: number;
  timeout_ms: number;
}

export interface AiFunctionBindingConfig {
  instance_id: string | null;
}

export interface AiTranslationParams {
  target_languages_priority: string[];
  system_prompt_override: string | null;
}

export type AiWritingTone = "formal" | "friendly" | "concise" | "expanded";

export interface AiWritingImproveParams {
  tone: AiWritingTone;
  system_prompt_override: string | null;
}

export type AiPromptOutputFormat = "structured" | "natural";

export interface AiPromptOptimizeParams {
  output_format: AiPromptOutputFormat;
  system_prompt_override: string | null;
}

export type AiTikTokScriptDuration = "15s" | "30s" | "60s";

export type AiTikTokScriptTone = "engaging" | "educational" | "persuasive";

export interface AiTikTokScriptParams {
  duration: AiTikTokScriptDuration;
  tone: AiTikTokScriptTone;
  system_prompt_override: string | null;
}

export type AiXPostTone = "engaging" | "professional" | "casual";

export type AiXPostMaxLength = "140" | "220" | "280";

export interface AiXPostParams {
  tone: AiXPostTone;
  max_length: AiXPostMaxLength;
  system_prompt_override: string | null;
}

export interface AiEngineConfig {
  version: 1;
  providers: AiProviderConfig[];
  bindings: {
    translation: AiFunctionBindingConfig;
    writing_improve: AiFunctionBindingConfig;
    prompt_optimize: AiFunctionBindingConfig;
    tiktok_script: AiFunctionBindingConfig;
    x_post: AiFunctionBindingConfig;
  };
  function_params: {
    translation: AiTranslationParams;
    writing_improve: AiWritingImproveParams;
    prompt_optimize: AiPromptOptimizeParams;
    tiktok_script: AiTikTokScriptParams;
    x_post: AiXPostParams;
  };
  custom_functions: CustomAiFunctionConfig[];
}

function getTranslationLanguagesSummary(params: AiTranslationParams): string {
  if (params.target_languages_priority.length === 0) {
    return "en, zh-CN, ja";
  }

  return params.target_languages_priority.join(", ");
}

export function buildDefaultTranslationSystemPrompt(
  params: AiTranslationParams,
): string {
  return `You are a professional translation assistant. Translate accurately and preserve meaning. Produce translations following priority languages: ${getTranslationLanguagesSummary(params)}. Do NOT add language code prefixes or labels to the output. Provide clean translation text only.`;
}

export function buildDefaultWritingImproveSystemPrompt(
  params: AiWritingImproveParams,
): string {
  const tone = params.tone.trim() || "friendly";
  return `You are a writing improvement assistant. Improve grammar, clarity, and structure while preserving meaning. Tone style: ${tone}.`;
}

export function buildDefaultPromptOptimizeSystemPrompt(
  params: AiPromptOptimizeParams,
): string {
  const outputFormat = params.output_format.trim() || "structured";
  return `You improve prompts for LLMs. Keep intent unchanged, improve clarity and constraints. Output format preference: ${outputFormat}.`;
}

export function buildDefaultTikTokScriptSystemPrompt(
  params: AiTikTokScriptParams,
): string {
  const duration = params.duration.trim() || "30s";
  const tone = params.tone.trim() || "engaging";
  return `You are a short-form video scriptwriter. Turn the input into a structured TikTok script for spoken delivery. Target duration: ${duration}. Tone: ${tone}. Output plain text with exactly these section headings in order: Hook, Main Beats, CTA, Shot Ideas. Keep each section concise, specific, and production-ready.`;
}

export function buildDefaultXPostSystemPrompt(
  params: AiXPostParams,
): string {
  const tone = params.tone.trim() || "engaging";
  const maxLength = params.max_length.trim() || "280";
  return `You are a social media copywriter for X. Turn the input into exactly one publish-ready X post. Tone: ${tone}. Maximum length: ${maxLength} characters. Output plain text only with no title, no explanation, no bullet list, no surrounding quotes, and no alternative versions.`;
}

export function getDefaultAiSystemPrompt(
  functionType: AiFunctionType,
  functionParams: AiEngineConfig["function_params"],
): string {
  switch (functionType) {
    case "translation":
      return buildDefaultTranslationSystemPrompt(functionParams.translation);
    case "prompt_optimize":
      return buildDefaultPromptOptimizeSystemPrompt(
        functionParams.prompt_optimize,
      );
    case "tiktok_script":
      return buildDefaultTikTokScriptSystemPrompt(
        functionParams.tiktok_script,
      );
    case "x_post":
      return buildDefaultXPostSystemPrompt(functionParams.x_post);
    default:
      return buildDefaultWritingImproveSystemPrompt(
        functionParams.writing_improve,
      );
  }
}

export function getEffectiveAiSystemPrompt(
  functionType: AiFunctionType,
  functionParams: AiEngineConfig["function_params"],
): string {
  const override = functionParams[functionType].system_prompt_override?.trim();
  if (override) {
    return override;
  }

  return getDefaultAiSystemPrompt(functionType, functionParams);
}

export interface AiTaskProviderConfig {
  provider_type: AiProviderType;
  api_base_url: string;
  api_key: string;
  model: string;
  max_tokens: number;
  temperature: number;
  timeout_ms: number;
  instance_id?: string | null;
}

export interface AiTaskInput {
  function_type: AiFunctionType | "custom";
  input_text: string;
  provider: AiTaskProviderConfig;
  function_params: AiEngineConfig["function_params"];
  custom_prompt?: {
    system_prompt: string;
    user_prompt: string;
  } | null;
}

export interface AiStartTaskResult {
  task_id: string;
}

export interface AiValidateProviderResult {
  ok: boolean;
  latency_ms: number | null;
  error: string | null;
}

export interface AiStreamEvent {
  task_id: string;
  delta: string;
  accumulated: string;
  done: boolean;
}

export interface AiCompletedEvent {
  task_id: string;
  result_text: string;
}

export interface AiFailedEvent {
  task_id: string;
  code: string;
  message: string;
  retryable: boolean;
}

export const DEFAULT_AI_ENGINE_CONFIG: AiEngineConfig = {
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
    translation: {
      target_languages_priority: ["en", "zh-CN", "ja"],
      system_prompt_override: null,
    },
    writing_improve: {
      tone: "friendly",
      system_prompt_override: null,
    },
    prompt_optimize: {
      output_format: "structured",
      system_prompt_override: null,
    },
    tiktok_script: {
      duration: "30s",
      tone: "engaging",
      system_prompt_override: null,
    },
    x_post: {
      tone: "engaging",
      max_length: "280",
      system_prompt_override: null,
    },
  },
  custom_functions: [],
};
