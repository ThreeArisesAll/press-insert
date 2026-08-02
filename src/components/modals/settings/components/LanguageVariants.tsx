import { useEffect, useState } from "react";
import { getSupportedLanguageVariants } from "../../../../api";
import { useTranslation } from "react-i18next";
import { useHotkeySettings } from "../../../../state/HotkeySettingsContext";
import { Select, type SelectOption } from "../../ui/Select";
import { STYLES } from "../constants";
import { setOutputLanguageVariant, type SupportedVariants } from "../../../../lib/types";

/**
 * Optional output conventions by language family. Auto leaves the family
 * absent from preferences so the model preserves the current input's variant.
 */
export function LanguageVariants() {
  const { t } = useTranslation();
  const { prefs, updatePrefs } = useHotkeySettings();
  const [variants, setVariants] = useState<SupportedVariants | null>(null);

  useEffect(() => {
    getSupportedLanguageVariants()
      .then(setVariants)
      .catch((err) => console.warn("[LanguageVariants] failed to load variants", err));
  }, []);

  const visibleLanguages = variants?.languages.filter((lang) => lang.variants.length > 1) ?? [];

  if (visibleLanguages.length === 0) return null;

  const handleChange = (languageFamily: string, variantKey: string) => {
    void updatePrefs((current) => ({
      ...current,
      outputLanguageVariants: setOutputLanguageVariant(current.outputLanguageVariants, languageFamily, variantKey),
    }));
  };

  return (
    <div className={STYLES.aiCardInner}>
      <p className="text-xs text-foreground">{t("settings.languageVariants.title")}</p>
      <p className="mt-1 text-xs text-foreground-variant">{t("settings.languageVariants.desc")}</p>
      <div className="mt-2 space-y-2">
        {visibleLanguages.map((lang) => (
          <div key={lang.key} className="grid grid-cols-2 items-center gap-2">
            <span className="text-xs text-foreground-variant">{lang.name}</span>
            <Select
              value={prefs?.outputLanguageVariants?.[lang.key] ?? ""}
              options={[
                { value: "", label: t("settings.languageVariants.auto") },
                ...lang.variants.map((v): SelectOption => ({ value: v.key, label: v.displayName })),
              ]}
              onChange={(value) => handleChange(lang.key, value)}
              ariaLabel={lang.name}
              triggerClassName="!rounded-sm w-full"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
