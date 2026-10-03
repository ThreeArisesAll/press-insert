import type { PreferencesPatch, UserPreferences } from "../lib/types";

/** Apply only the edit's fields; used for pending drafts and browser dev data. */
export function applyPreferencesPatch(current: UserPreferences, changes: PreferencesPatch): UserPreferences {
  const { hotkeyMode, outputLanguageVariants, ...fields } = changes;
  const next = { ...current, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) };
  if (hotkeyMode !== undefined) next.hotkey = { ...current.hotkey, mode: hotkeyMode };
  if (outputLanguageVariants) {
    next.outputLanguageVariants = { ...current.outputLanguageVariants };
    for (const [family, variant] of Object.entries(outputLanguageVariants)) {
      if (variant) next.outputLanguageVariants[family] = variant;
      else delete next.outputLanguageVariants[family];
    }
  }
  return next;
}
