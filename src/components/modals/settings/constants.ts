import type {
  AiProviderType,
  AiWritingTone,
  AiPromptOutputFormat,
  AiTikTokScriptDuration,
  AiTikTokScriptTone,
  AiXPostMaxLength,
  AiXPostTone,
} from "../../../types";

export type AsrPresetId =
  | "volcengine"
  | "bailian"
  | "siliconflow"
  | "zhipu"
  | "groq"
  | "whisper"
  | "openrouter"
  | "xiaomi-mimo-asr"
  | "foundry-local-whisper"
  | "sherpa-onnx-local";

export const PROVIDER_TYPE_OPTIONS: Array<{ value: AiProviderType; label: string }> = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "ollama", label: "Ollama" },
  { value: "custom", label: "Custom" },
];

export const WRITING_TONE_OPTIONS: Array<{ value: AiWritingTone; label: string }> = [
  { value: "formal", label: "settings.writingToneFormal" },
  { value: "friendly", label: "settings.writingToneFriendly" },
  { value: "concise", label: "settings.writingToneConcise" },
  { value: "expanded", label: "settings.writingToneExpanded" },
];

export const PROMPT_OUTPUT_OPTIONS: Array<{ value: AiPromptOutputFormat; label: string }> = [
  { value: "structured", label: "settings.promptOutputStructured" },
  { value: "natural", label: "settings.promptOutputNatural" },
];

export const TIKTOK_SCRIPT_DURATION_OPTIONS: Array<{ value: AiTikTokScriptDuration; label: string }> = [
  { value: "15s", label: "15s" },
  { value: "30s", label: "30s" },
  { value: "60s", label: "60s" },
];

export const TIKTOK_SCRIPT_TONE_OPTIONS: Array<{ value: AiTikTokScriptTone; label: string }> = [
  { value: "engaging", label: "settings.tikTokToneEngaging" },
  { value: "educational", label: "settings.tikTokToneEducational" },
  { value: "persuasive", label: "settings.tikTokTonePersuasive" },
];

export const X_POST_TONE_OPTIONS: Array<{ value: AiXPostTone; label: string }> = [
  { value: "engaging", label: "settings.xPostToneEngaging" },
  { value: "professional", label: "settings.xPostToneProfessional" },
  { value: "casual", label: "settings.xPostToneCasual" },
];

export const X_POST_MAX_LENGTH_OPTIONS: Array<{ value: AiXPostMaxLength; label: string }> = [
  { value: "140", label: "140" },
  { value: "220", label: "220" },
  { value: "280", label: "280" },
];

/**
 * Spacing scale (base: 4px). Use only these values for consistent visual rhythm.
 *
 *   1 (4px)   — Tight inline gaps: action buttons, pills, label→description margin
 *   2 (8px)   — Element grouping: card item gaps, section-title→content, field→input
 *   3 (12px)  — Sparse separation: explicit full-unit spacer only
 *   4 (16px)  — Section/card separation: outer card gap, card padding, modal section gap
 *
 * Padding:
 *   Cards: p-4 (16px)
 *   Form controls (input / select / textarea / button): px-3 py-2 (12×8px)
 *   Small inline controls (pill / small action): px-2 py-1 (8×4px)
 */
export const STYLES = {
  labelPrimary: "text-sm text-foreground",

  sectionTitle: "text-sm font-semibold text-foreground",

  section: "rounded-2xl border border-border/20 p-4",

  aiCard: "rounded-lg bg-surface p-4",

  aiCardInner: "rounded-md bg-background p-4",

  aiSubtitle: "text-xs text-foreground-variant",

  aiInput:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-xs text-foreground placeholder:text-foreground-variant perfect-flat",

  aiSelect: "!rounded-sm bg-surface-variant !px-3 !py-2",

  aiTextarea:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-xs text-foreground placeholder:text-foreground-variant perfect-flat min-h-32 resize-none",

  actionButton: "text-xs",

  enableButton:
    "self-start text-xs px-3 py-2 bg-secondary text-white rounded-sm font-medium font-inherit cursor-pointer transition-colors duration-200",

  aiInlineButton:
    "inline-flex items-center justify-center rounded-sm bg-surface-variant px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  aiDangerButton:
    "inline-flex items-center justify-center rounded-sm bg-destructive/20 px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-destructive/40 disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  smallActionButton:
    "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-foreground-variant bg-surface-variant hover:bg-primary hover:text-foreground transition-colors duration-200 cursor-pointer",

  segmentButton: "rounded-sm p-2 text-xs uppercase transition-colors duration-200",

  pillBase: "inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs whitespace-nowrap shrink-0",
};
