import { invoke } from "@tauri-apps/api/core";
import type { SupportedVariants } from "../lib/types";

/** Fetch the supported language variants (used by the settings language dropdown). */
export function getSupportedLanguageVariants(): Promise<SupportedVariants> {
  return invoke<SupportedVariants>("get_supported_language_variants");
}
