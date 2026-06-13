// Default export: the single i18next instance (for `import i18n from "../i18n"`).
export { default } from "./I18nProvider";

// Named exports — unified API for both press-insert and openless consumers.
export {
  I18nProvider,
  useI18n,
  getPersistedLocale,
  persistLocale,
  getLocalePreference,
  setLocalePreference,
  outputPrefsForLocale,
  SUPPORTED_LOCALES,
  FOLLOW_SYSTEM,
} from "./I18nProvider";
export type { SupportedLocale, Locale } from "./I18nProvider";
