import type {
  PasteHotkeyMode,
  AiProviderType,
  AiWritingTone,
  AiPromptOutputFormat,
  AiTikTokScriptDuration,
  AiTikTokScriptTone,
  AiXPostMaxLength,
  AiXPostTone,
} from "../../../types";

/**
 * 粘贴快捷键选项配置
 */
const isMac = typeof navigator !== "undefined" && navigator.platform.toUpperCase().indexOf("MAC") >= 0;
const MOD = isMac ? "Cmd" : "Ctrl";

export const PASTE_HOTKEY_OPTIONS: Array<{ value: PasteHotkeyMode; label: string }> = [
  { value: "ctrl-v", label: `${MOD}+V` },
  { value: "ctrl-shift-v", label: `${MOD}+Shift+V` },
];

/**
 * AI Provider类型选项配置
 */
export const PROVIDER_TYPE_OPTIONS: Array<{ value: AiProviderType; label: string }> = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "ollama", label: "Ollama" },
  { value: "custom", label: "Custom" },
];

/**
 * 写作语气选项配置
 */
export const WRITING_TONE_OPTIONS: Array<{ value: AiWritingTone; label: string }> = [
  { value: "formal", label: "settings.writingToneFormal" },
  { value: "friendly", label: "settings.writingToneFriendly" },
  { value: "concise", label: "settings.writingToneConcise" },
  { value: "expanded", label: "settings.writingToneExpanded" },
];

/**
 * 提示输出格式选项配置
 */
export const PROMPT_OUTPUT_OPTIONS: Array<{ value: AiPromptOutputFormat; label: string }> = [
  { value: "structured", label: "settings.promptOutputStructured" },
  { value: "natural", label: "settings.promptOutputNatural" },
];

/**
 * TikTok脚本时长选项配置
 */
export const TIKTOK_SCRIPT_DURATION_OPTIONS: Array<{ value: AiTikTokScriptDuration; label: string }> = [
  { value: "15s", label: "15s" },
  { value: "30s", label: "30s" },
  { value: "60s", label: "60s" },
];

/**
 * TikTok脚本语气选项配置
 */
export const TIKTOK_SCRIPT_TONE_OPTIONS: Array<{ value: AiTikTokScriptTone; label: string }> = [
  { value: "engaging", label: "settings.tikTokToneEngaging" },
  { value: "educational", label: "settings.tikTokToneEducational" },
  { value: "persuasive", label: "settings.tikTokTonePersuasive" },
];

/**
 * X帖子语气选项配置
 */
export const X_POST_TONE_OPTIONS: Array<{ value: AiXPostTone; label: string }> = [
  { value: "engaging", label: "settings.xPostToneEngaging" },
  { value: "professional", label: "settings.xPostToneProfessional" },
  { value: "casual", label: "settings.xPostToneCasual" },
];

/**
 * X帖子最大长度选项配置
 */
export const X_POST_MAX_LENGTH_OPTIONS: Array<{ value: AiXPostMaxLength; label: string }> = [
  { value: "140", label: "140" },
  { value: "220", label: "220" },
  { value: "280", label: "280" },
];

/**
 * 样式类名配置
 */
export const STYLES = {
  /**
   * 模态框章节容器样式
   */
  section: "rounded-2xl border border-border/20 p-4",

  /**
   * 面板容器样式
   */
  panel: "rounded-lg bg-surface p-4",

  /**
   * 分段控制网格样式（默认3列）
   */
  segmentGrid: "mt-2 grid grid-cols-3 gap-2",

  /**
   * 分段控制网格样式（2列）
   */
  segmentGridTwoCols: "mt-2 grid grid-cols-2 gap-2",

  /**
   * 操作按钮样式
   */
  actionButton: "text-xs",

  /**
   * AI配置输入框样式
   */
  aiInput:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat",

  /**
   * AI配置卡片样式
   */
  aiCard: "rounded-lg border border-border/20 p-4",

  /**
   * AI配置副标题样式
   */
  aiSubtitle: "text-xs text-foreground-variant",

  /**
   * AI内联按钮样式
   */
  aiInlineButton:
    "inline-flex items-center justify-center rounded-sm bg-surface-variant px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50 perfect-flat",

  /**
   * AI危险操作按钮样式
   */
  aiDangerButton:
    "inline-flex items-center justify-center rounded-sm bg-destructive/20 px-3 py-2 text-xs leading-none text-foreground transition-colors duration-200 hover:bg-destructive/40 disabled:cursor-not-allowed disabled:opacity-50 perfect-flat",

  /**
   * AI选择框样式
   */
  aiSelect: "!rounded-sm bg-surface-variant px-3 py-2",

  /**
   * AI文本域样式
   */
  aiTextarea:
    "w-full rounded-sm bg-surface-variant px-3 py-2 text-sm text-foreground placeholder:text-foreground-variant perfect-flat min-h-32 resize-y",
};
