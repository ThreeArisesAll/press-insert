// Default export: the single i18next instance (for `import i18n from "../i18n"`).
export { default } from "./I18nProvider";

// Named exports — unified API for all consumers.
export {
  I18nProvider,
  useI18n,
  getPersistedLocale,
  persistLocale,
  getLocalePreference,
  setLocalePreference,
  outputPrefsForLocale,
  resolvedLocaleFromI18n,
  SUPPORTED_LOCALES,
  FOLLOW_SYSTEM,
} from "./I18nProvider";
export type { SupportedLocale, Locale } from "./I18nProvider";
