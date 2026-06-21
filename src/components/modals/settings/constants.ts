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
  | "xiaomi-mimo-asr";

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

export const STYLES = {
  labelPrimary: "text-sm text-foreground",

  sectionTitle: "text-sm font-semibold text-foreground",

  section: "rounded-2xl border border-border/20 p-4 perfect-flat",

  aiCard: "rounded-xl bg-surface p-4 perfect-flat",

  aiCardInner: "rounded-lg bg-background p-4 perfect-flat",

  aiSubtitle: "text-xs text-foreground-variant",

  aiInput:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-xs text-foreground placeholder:text-foreground-variant disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  aiSelect:
    "!rounded-sm !bg-surface-variant !min-w-[192px] !px-3 !py-2 disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  aiTextarea:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-xs text-foreground placeholder:text-foreground-variant disabled:cursor-not-allowed disabled:opacity-40 perfect-flat min-h-32 resize-none block",

  actionButton: "text-xs rounded-sm uppercase disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  aiInlineButton:
    "inline-flex items-center justify-center uppercase rounded-sm bg-surface px-3 py-2 gap-1 text-xs text-foreground transition-colors duration-200 hover:bg-surface-variant disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  aiDangerButton:
    "inline-flex items-center justify-center uppercase rounded-sm bg-destructive/20 px-3 py-2 gap-1 text-xs text-foreground transition-colors duration-200 hover:bg-destructive/40 disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  smallActionButton:
    "inline-flex items-center gap-1 rounded-sm uppercase px-2 py-1 text-xs text-foreground-variant bg-surface-variant hover:bg-primary hover:text-foreground transition-colors duration-200 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  segmentButton:
    "rounded-sm p-2 text-xs uppercase transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40 perfect-flat",

  pillBase: "inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs whitespace-nowrap shrink-0 perfect-flat",
};
