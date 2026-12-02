import { invoke } from "@tauri-apps/api/core";
import { rejectVoiceInput, VOICE_INPUT_AVAILABLE } from "../lib/voiceInputAvailability";
import type { SupportedVariants } from "../lib/types";

/** Fetch the supported language variants (used by the settings language dropdown). */
export function getSupportedLanguageVariants(): Promise<SupportedVariants> {
  if (!VOICE_INPUT_AVAILABLE) return rejectVoiceInput();
  return invoke<SupportedVariants>("get_supported_language_variants");
}
