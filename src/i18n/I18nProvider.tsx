/**
 * Unified I18nProvider — single i18next instance for all locales.
 *
 * Merges press-insert (zh-CN + en) and additional locale (zh-CN, zh-TW, en, ja, ko)
 * translation resources into one i18next instance. Supports FOLLOW_SYSTEM
 * mode that auto-detects locale from navigator.language.
 *
 * Architecture:
 * - Module-level i18next instance (created once) shared between:
 *   1. <I18nextProvider> React context → useTranslation() in speech/voice components
 *   2. useI18n() custom hook → used in press-insert components
 *   3. Direct default-export import → i18n.language in lib/hotkey.ts etc.
 * - All three paths access the SAME instance, so language changes stay in sync.
 */

import React, { createContext, useCallback, useContext, useMemo, useRef } from "react";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { I18nextProvider } from "react-i18next";

// Press-insert resources
import { en as enPressInsert } from "./en";
import { zh as zhPressInsert } from "./zh";

// Additional locale resources
import { en as enOpenless } from "./en-openless";
import { zhCN } from "./zh-CN";
import { zhTW } from "./zh-TW";
import { ja } from "./ja";
import { ko } from "./ko";

// ── Types ────────────────────────────────────────────────────────────────────

export const SUPPORTED_LOCALES = ["zh-CN", "zh-TW", "en", "ja", "ko"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** Backward-compatible alias for press-insert consumers. */
export type Locale = SupportedLocale;

export const FOLLOW_SYSTEM = "system";
const FOLLOW_SYSTEM_VALUE = FOLLOW_SYSTEM;

const LOCALE_STORAGE_KEY = "press-insert-locale";
const LEGACY_OPENLESS_STORAGE_KEY = "ol.locale";

// ── Deep merge ───────────────────────────────────────────────────────────────

/** Recursively merge `source` into `target`. Target keys take priority. */
function deepMerge<T extends Record<string, unknown>>(target: T, source: T): T {
  const result = { ...target };
  for (const key in source) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const sv = source[key];
    const tv = result[key];
    if (
      sv !== null &&
      typeof sv === "object" &&
      !Array.isArray(sv) &&
      tv !== null &&
      typeof tv === "object" &&
      !Array.isArray(tv)
    ) {
      result[key] = deepMerge(tv as Record<string, unknown>, sv as Record<string, unknown>) as T[Extract<
        keyof T,
        string
      >];
    } else if (!(key in result)) {
      // Only add if target doesn't already have this key
      result[key] = sv;
    }
  }
  return result;
}

// ── Locale detection ─────────────────────────────────────────────────────────

function detectSystemLocale(): SupportedLocale {
  if (typeof navigator === "undefined") return "zh-CN";
  const nav = (navigator.language || "").toLowerCase();
  if (nav.startsWith("zh")) {
    if (nav.includes("hant") || nav.includes("tw") || nav.includes("hk") || nav.includes("mo")) return "zh-TW";
    return "zh-CN";
  }
  if (nav.startsWith("ja")) return "ja";
  if (nav.startsWith("ko")) return "ko";
  return "en";
}

function resolveLocalePreference(pref: SupportedLocale | typeof FOLLOW_SYSTEM_VALUE): SupportedLocale {
  if (pref === FOLLOW_SYSTEM_VALUE) return detectSystemLocale();
  return pref;
}

// ── Persistence ──────────────────────────────────────────────────────────────

function getStoredLocale(): SupportedLocale | null {
  if (typeof window === "undefined") return null;
  const raw =
    window.localStorage.getItem(LOCALE_STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_OPENLESS_STORAGE_KEY);
  if (raw === "zh-CN" || raw === "zh-TW" || raw === "en" || raw === "ja" || raw === "ko") return raw;
  return null;
}

/**
 * Current persisted preference. Returns 'system' if user hasn't explicitly
 * chosen a locale. Distinct from i18n.language which is always resolved.
 */
export function getLocalePreference(): SupportedLocale | typeof FOLLOW_SYSTEM_VALUE {
  return getStoredLocale() ?? FOLLOW_SYSTEM_VALUE;
}

/** Persist locale to localStorage. Cleans up legacy locale key. */
export function persistLocale(locale: SupportedLocale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    window.localStorage.removeItem(LEGACY_OPENLESS_STORAGE_KEY);
  } catch {
    // localStorage unavailable (SSR / private browsing)
  }
}

/**
 * Set user locale preference and immediately switch i18n language.
 * Pass `FOLLOW_SYSTEM` to clear the stored preference and follow
 * navigator.language.
 */
export async function setLocalePreference(
  pref: SupportedLocale | typeof FOLLOW_SYSTEM_VALUE,
): Promise<SupportedLocale> {
  const resolved = resolveLocalePreference(pref);
  try {
    if (pref === FOLLOW_SYSTEM_VALUE) {
      window.localStorage.removeItem(LOCALE_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_OPENLESS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, pref);
      window.localStorage.removeItem(LEGACY_OPENLESS_STORAGE_KEY);
    }
  } catch {
    // localStorage unavailable
  }
  await i18n.changeLanguage(resolved);
  return resolved;
}

/** @deprecated Use getStoredLocale() + detectSystemLocale() instead. */
export function getPersistedLocale(): SupportedLocale {
  return getStoredLocale() ?? detectSystemLocale();
}

// ── Translation resources (merged) ───────────────────────────────────────────

// Deep-merge: press-insert resources win for overlapping keys.
const mergedZhCN = deepMerge(
  zhCN as unknown as Record<string, unknown>,
  zhPressInsert as unknown as Record<string, unknown>,
) as typeof zhCN;

const mergedEn = deepMerge(
  enOpenless as unknown as Record<string, unknown>,
  enPressInsert as unknown as Record<string, unknown>,
) as typeof enOpenless;

const initialLng: SupportedLocale = getStoredLocale() ?? detectSystemLocale();

// ── Single i18next instance (module-level singleton) ─────────────────────────

const i18n = i18next.createInstance();
i18n.use(initReactI18next).init({
  resources: {
    "zh-CN": { translation: mergedZhCN },
    "zh-TW": { translation: zhTW },
    en: { translation: mergedEn },
    ja: { translation: ja },
    ko: { translation: ko },
  },
  lng: initialLng,
  fallbackLng: "zh-CN",
  supportedLngs: SUPPORTED_LOCALES as unknown as string[],
  partialBundledLanguages: true, // all resources are bundled — no backend
  interpolation: { escapeValue: false }, // React already escapes
  react: { useSuspense: false }, // render immediately
});

/** The single i18next instance shared across the entire application. */
export default i18n;

// ── outputPrefsForLocale ─────────────────────────────────────────────────────

/**
 * Derive Chinese-script / output-language preferences from the resolved locale.
 * Used by the coordinator to select ASR prompt language and script variant.
 */
export function outputPrefsForLocale(resolved: SupportedLocale): {
  chineseScriptPreference: "simplified" | "traditional" | "auto";
  outputLanguagePreference: "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";
} {
  if (resolved === "zh-CN") {
    return { chineseScriptPreference: "simplified", outputLanguagePreference: "zhCn" };
  }
  if (resolved === "zh-TW") {
    return { chineseScriptPreference: "traditional", outputLanguagePreference: "zhTw" };
  }
  if (resolved === "en") {
    return { chineseScriptPreference: "auto", outputLanguagePreference: "en" };
  }
  if (resolved === "ja") {
    return { chineseScriptPreference: "auto", outputLanguagePreference: "ja" };
  }
  if (resolved === "ko") {
    return { chineseScriptPreference: "auto", outputLanguagePreference: "ko" };
  }
  return { chineseScriptPreference: "auto", outputLanguagePreference: "auto" };
}

// ── React Context ────────────────────────────────────────────────────────────

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: Record<string, any>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

// ── Provider ─────────────────────────────────────────────────────────────────

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = React.useState<SupportedLocale>(
    () => (i18n.language as SupportedLocale) || initialLng,
  );

  const prevLocaleRef = useRef(locale);

  // Sync React state → i18next when locale changes (e.g. from LanguageSection)
  if (prevLocaleRef.current !== locale) {
    i18n.changeLanguage(locale);
    prevLocaleRef.current = locale;
  }

  const setLocale = useCallback((newLocale: SupportedLocale) => {
    setLocaleState(newLocale);
    persistLocale(newLocale);
  }, []);

  const messages = (i18n.getResourceBundle(locale, "translation") || {}) as Record<string, any>;

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      // i18next returns the key itself when translation is missing
      return i18n.t(key, params as Record<string, unknown> | undefined);
    },
    [locale],
  );

  const ctx = useMemo<I18nContextValue>(() => ({ locale, setLocale, t, messages }), [locale, setLocale, t, messages]);

  return (
    <I18nextProvider i18n={i18n}>
      <I18nContext.Provider value={ctx}>{children}</I18nContext.Provider>
    </I18nextProvider>
  );
};

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an <I18nProvider>");
  }
  return ctx;
}
