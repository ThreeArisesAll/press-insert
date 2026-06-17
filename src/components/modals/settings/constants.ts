import type {
  AiProviderType,
  AiWritingTone,
  AiPromptOutputFormat,
  AiTikTokScriptDuration,
  AiTikTokScriptTone,
  AiXPostMaxLength,
  AiXPostTone,
} from "../../../types";

// ASR provider id set, one-to-one correspondence with ASR_PRESETS in ProvidersSection.tsx.
// Split into a separate type so LocalModel / ProvidersSection can share the same definition without circular dependency.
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
  // ── Semantic text ──────────────────────────────────────────────
  /** Primary label / body text */
  labelPrimary: "text-sm text-foreground",

  /** Section or card title */
  sectionTitle: "text-sm font-semibold text-foreground",

  // ── Layout structure ──────────────────────────────────────────
  /** Top-level section wrapper */
  section: "rounded-2xl border border-border/20 p-4",

  /** Card / panel (rounded container with surface background) */
  aiCard: "rounded-lg bg-surface p-4",

  /** Secondary / description / auxiliary text (same as label semantic) */
  aiSubtitle: "text-xs text-foreground-variant",

  // ── Form controls ─────────────────────────────────────────────
  aiInput:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat",

  aiSelect: "!rounded-sm bg-surface-variant px-3 py-2",

  aiTextarea:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat min-h-32 resize-y",

  // ── Buttons ───────────────────────────────────────────────────
  actionButton: "text-xs",

  /** Primary CTA button (e.g. "Enable" on shortcut cards) */
  enableButton:
    "self-start text-xs py-1.5 px-3.5 bg-secondary text-white rounded-sm font-medium font-inherit cursor-pointer transition-colors duration-200",

  aiInlineButton:
    "inline-flex items-center justify-center rounded-sm bg-surface-variant px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat",

  aiDangerButton:
    "inline-flex items-center justify-center rounded-sm bg-destructive/20 px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-destructive/40 disabled:cursor-not-allowed disabled:opacity-50 perfect-flat",

  smallActionButton:
    "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-foreground-variant bg-surface-variant hover:bg-primary hover:text-foreground transition-colors duration-200 cursor-pointer",

  // ── Misc ──────────────────────────────────────────────────────
  /** Segmented control button */
  segmentButton: "rounded-sm p-2 text-xs uppercase transition-colors duration-200",

  /** Permission status pill base */
  pillBase: "inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs whitespace-nowrap shrink-0",
};
