import {
  PromptOptimizeIcon,
  SocialPostIcon,
  Sparkles,
  TikTokScriptIcon,
  TranslationIcon,
  WritingImproveIcon,
} from "../icons";
import type { BuiltinAiMenuOption } from "./types";

export const MIN_TRIGGER_INTERVAL_MS = 400;
export const PANEL_WIDTH_CLASS = "w-[28rem] max-w-[min(28rem,calc(100vw-2rem))]";
export const OVERLAY_GAP_PX = 0;
export const PANEL_VIEWPORT_MARGIN_PX = 16;
export const MENU_MIN_VISIBLE_HEIGHT_PX = 96;
export const PANEL_MIN_VISIBLE_HEIGHT_PX = 180;
export const PANEL_DIRECTION_SWITCH_THRESHOLD_PX = 48;
export const MENU_FALLBACK_HEIGHT_PX = 136;
export const PANEL_FALLBACK_HEIGHT_PX = 420;
export const MENU_FALLBACK_WIDTH_PX = 160;
export const PANEL_FALLBACK_WIDTH_PX = 448;

export const TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

export const AI_EVENT_STREAM = "ai://stream";
export const AI_EVENT_COMPLETED = "ai://completed";
export const AI_EVENT_FAILED = "ai://failed";

export const ERROR_CODE_TIMEOUT = "timeout";
export const ERROR_CODE_RATE_LIMIT = "rate_limit";
export const ERROR_CODE_AUTH = "auth";
export const ERROR_CODE_CANCELLED = "cancelled";
export const ERROR_CODE_INVALID_CONFIG = "invalid_config";
export const ERROR_CODE_INVALID_INPUT = "invalid_input";
export const ERROR_CODE_NO_LIBS = "no_libraries";
export const ERROR_CODE_INVALID_LIB = "invalid_library";
export const ERROR_CODE_RESULT_ACTION = "result_action_error";
export const ERROR_CODE_REQUEST = "request_error";

export const BUILTIN_AI_MENU_OPTIONS: BuiltinAiMenuOption[] = [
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
