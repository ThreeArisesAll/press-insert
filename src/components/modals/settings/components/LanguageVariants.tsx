import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { SelectLite, type SelectLiteOption } from "../../../ui/Select";
import { deriveDefaultLanguageVariants } from "../../../../lib/types";
import type { SupportedVariants } from "../../../../lib/types";

/**
 * Language variant selector — Typeless-style per-language dropdown.
 *
 * Shows every language that has more than one variant option
 * (e.g. "简体中文" has only 1 → hidden). Languages not currently in
 * `workingLanguages` can still be configured here; their variant only takes
 * effect once the language is added to `workingLanguages`.
 *
 * If no languages qualify, the entire card is hidden.
 * No "follow dictation" toggle — variant guidance is always injected.
 *
 * Defaults are derived from the backend's `get_supported_language_variants`
 * response so that the frontend never hardcodes variant defaults.
 */
export function LanguageVariants() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const [variants, setVariants] = useState<SupportedVariants | null>(null);
  const mergedDefaultsRef = useRef(false);

  useEffect(() => {
    invoke<SupportedVariants>("get_supported_language_variants")
      .then(setVariants)
      .catch((err) => console.warn("[LanguageVariants] failed to load variants", err));
  }, []);

  // Derive defaults from the backend single source of truth and merge any
  // missing keys into prefs. User overrides are preserved.
  useEffect(() => {
    if (!variants || !prefs || mergedDefaultsRef.current) return;
    const derived = deriveDefaultLanguageVariants(variants);
    const hasMissing = Object.keys(derived).some((lang) => !(lang in (prefs.languageVariants ?? {})));
    if (!hasMissing) {
      mergedDefaultsRef.current = true;
      return;
    }
    void updatePrefs((current) => ({
      ...current,
      languageVariants: { ...derived, ...(current.languageVariants ?? {}) },
    }));
    mergedDefaultsRef.current = true;
  }, [variants, prefs, updatePrefs]);

  // Show every language that has more than one variant option.
  const visibleLanguages = useMemo(() => {
    if (!variants) return [];
    return variants.languages.filter((lang) => lang.variants.length > 1);
  }, [variants]);

  // Hide entire card if no languages qualify.
  if (visibleLanguages.length === 0) return null;

  const handleChange = async (languageName: string, variantKey: string) => {
    await updatePrefs((current) => ({
      ...current,
      languageVariants: { ...current.languageVariants, [languageName]: variantKey },
    }));
  };

  return (
    <div className="rounded-lg bg-background p-4">
      <p className="text-sm text-foreground">{t("settings.languageVariants.title")}</p>
      <p className="mt-1 text-xs text-foreground-variant">{t("settings.languageVariants.desc")}</p>
      <div className="mt-2 space-y-2">
        {visibleLanguages.map((lang) => {
          const currentKey = prefs?.languageVariants?.[lang.name] ?? "";
          return (
            <div key={lang.name} className="flex items-center justify-between gap-2">
              <span className="text-sm text-foreground-variant">{lang.name}</span>
              <SelectLite
                value={currentKey}
                options={lang.variants.map((v): SelectLiteOption => ({ value: v.key, label: v.displayName }))}
                onChange={(value) => handleChange(lang.name, value)}
                ariaLabel={lang.name}
                triggerClassName="rounded-sm"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
