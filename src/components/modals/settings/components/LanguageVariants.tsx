import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { Select, type SelectOption } from "../../ui/Select";
import { STYLES } from "../constants";
import type { SupportedVariants } from "../../../../lib/types";

/**
 * Per-language variant dropdown. Only shown for languages with >1 variant.
 * Hidden entirely if none qualify. Defaults are merged by the backend
 * (`#[serde(default = "default_language_variants")]`).
 */
export function LanguageVariants() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const [variants, setVariants] = useState<SupportedVariants | null>(null);

  useEffect(() => {
    invoke<SupportedVariants>("get_supported_language_variants")
      .then(setVariants)
      .catch((err) => console.warn("[LanguageVariants] failed to load variants", err));
  }, []);

  const visibleLanguages = variants?.languages.filter((lang) => lang.variants.length > 1) ?? [];

  if (visibleLanguages.length === 0) return null;

  const handleChange = (languageName: string, variantKey: string) => {
    void updatePrefs((current) => ({
      ...current,
      languageVariants: { ...current.languageVariants, [languageName]: variantKey },
    }));
  };

  return (
    <div className={STYLES.aiCardInner}>
      <p className="text-xs text-foreground">{t("settings.languageVariants.title")}</p>
      <p className="mt-1 text-xs text-foreground-variant">{t("settings.languageVariants.desc")}</p>
      <div className="mt-2 space-y-2">
        {visibleLanguages.map((lang) => (
          <div key={lang.name} className="grid grid-cols-2 items-center gap-2">
            <span className="text-xs text-foreground-variant">{lang.name}</span>
            <Select
              value={prefs?.languageVariants?.[lang.name] ?? ""}
              options={lang.variants.map((v): SelectOption => ({ value: v.key, label: v.displayName }))}
              onChange={(value) => handleChange(lang.name, value)}
              ariaLabel={lang.name}
              triggerClassName="!rounded-sm w-full"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
