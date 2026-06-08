/**
 * I18nProvider — React Context for application-wide internationalization.
 *
 * Backed by i18next / react-i18next internally, but exposes the same
 * adapter API so that every consumer component keeps working unchanged:
 *
 *   const { t, locale, setLocale, messages } = useI18n();
 *   t('common.cancel')        // → "Cancel" / "取消"
 *   t('nav.theme', { mode })  // → "Theme: Dark" / "主题：深色"
 */

import React, { createContext, useCallback, useContext, useMemo, useRef } from "react";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import { en } from "./en";
import { zh } from "./zh";
import type { I18nMessages } from "./en";

export type Locale = "zh-CN" | "en";

const LOCALE_STORAGE_KEY = "press-insert-locale";

const translations: Record<Locale, I18nMessages> = { "zh-CN": zh, en };

/**
 * Retrieve persisted locale from localStorage.
 */
export function getPersistedLocale(): Locale {
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === "zh-CN" || stored === "en") return stored;
  } catch {
    // localStorage unavailable
  }

  return "en";
}

/**
 * Persist locale to localStorage.
 */
export function persistLocale(locale: Locale): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // localStorage unavailable
  }
}

// ── Create i18next instance ─────────────────────────────────────────────────

function createI18nInstance(locale: Locale) {
  const instance = i18next.createInstance();
  instance.init({
    lng: locale,
    fallbackLng: "en",
    resources: {
      en: { translation: en },
      "zh-CN": { translation: zh },
    },
    interpolation: {
      escapeValue: false, // React already escapes
    },
  });
  return instance;
}

// ── Context ──────────────────────────────────────────────────────────────────

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  messages: I18nMessages;
}

const I18nContext = createContext<I18nContextValue | null>(null);

// ── Provider ─────────────────────────────────────────────────────────────────

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = React.useState<Locale>(getPersistedLocale);

  // Keep a stable i18next instance; recreate on locale change
  const i18nRef = useRef(createI18nInstance(locale));
  const prevLocaleRef = useRef(locale);

  if (prevLocaleRef.current !== locale) {
    i18nRef.current.changeLanguage(locale);
    prevLocaleRef.current = locale;
  }

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    persistLocale(newLocale);
  }, []);

  const messages = translations[locale];

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      const result = i18nRef.current.t(key, params as Record<string, unknown> | undefined);
      // i18next returns the key itself when a key is missing — same behaviour as old impl
      return result;
    },
    [locale],
  );

  const ctx = useMemo<I18nContextValue>(() => ({ locale, setLocale, t, messages }), [locale, setLocale, t, messages]);

  return (
    <I18nextProvider i18n={i18nRef.current}>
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
