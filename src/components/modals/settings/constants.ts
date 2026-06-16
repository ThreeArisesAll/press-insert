import type {
  AiProviderType,
  AiWritingTone,
  AiPromptOutputFormat,
  AiTikTokScriptDuration,
  AiTikTokScriptTone,
  AiXPostMaxLength,
  AiXPostTone,
} from "../../../types";

/**
 * AI Provider type option configuration
 */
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

/**
 * TikTok script duration option configuration
 */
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

export const STYLES = {
  section: "rounded-2xl border border-border/20 p-4",

  actionButton: "text-xs",

  aiInput:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat",

  /**
   * Card / panel style (rounded container with surface background)
   */
  aiCard: "rounded-lg bg-surface p-4",

  /**
   * AI config subtitle style (description/auxiliary text)
   */
  aiSubtitle: "text-xs text-foreground-variant",

  /**
   * AI inline button style
   */
  aiInlineButton:
    "inline-flex items-center justify-center rounded-sm bg-surface-variant px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat",

  aiDangerButton:
    "inline-flex items-center justify-center rounded-sm bg-destructive/20 px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-destructive/40 disabled:cursor-not-allowed disabled:opacity-50 perfect-flat",

  /**
   * AI select style
   */
  aiSelect: "!rounded-sm bg-surface-variant px-3 py-2",

  /**
   * AI textarea style
   */
  aiTextarea:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat min-h-32 resize-y",

  /**
   * Permission status pill base style
   */
  pillBase:
    "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0",

  /**
   * Small action button style (Grant / Open System / Retry)
   */
  smallActionButton:
    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-foreground-variant bg-surface-variant hover:bg-primary hover:text-foreground transition-colors cursor-pointer",

  /**
   * Segmented control button style
   */
  segmentButton: "rounded-sm p-2 text-xs uppercase transition-colors duration-200",
};
