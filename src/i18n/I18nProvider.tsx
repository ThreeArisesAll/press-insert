/**
 * I18nProvider — React Context for application-wide internationalization.
 *
 * Usage:
 *   const { t, locale, setLocale } = useI18n();
 *   t('common.cancel')        // → "Cancel" / "取消"
 *   t('nav.theme', { mode })  // → "Theme: Dark" / "主题：深色"
 */

import React, { createContext, useCallback, useContext, useMemo } from "react";
import { en } from "./en";
import { zh } from "./zh";
import type { I18nMessages } from "./en";

export type Locale = "zh-CN" | "en";

const LOCALE_STORAGE_KEY = "press-insert-locale";

const translations: Record<Locale, I18nMessages> = {
  "zh-CN": zh,
  en,
};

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

  // Detect browser language, fall back to English
  if (typeof navigator !== "undefined") {
    const lang = navigator.language.toLowerCase();
    if (lang === "zh-cn" || lang === "zh" || lang === "zh-hans") {
      return "zh-CN";
    }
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

  const setLocale = useCallback((newLocale: Locale) => {
    setLocaleState(newLocale);
    persistLocale(newLocale);
  }, []);

  const messages = translations[locale];

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      // Walk the key path: "common.cancel" → messages["common"]["cancel"]
      const parts = key.split(".");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let value: any = messages;
      for (const part of parts) {
        if (value == null || typeof value !== "object") return key;
        value = value[part as keyof typeof value];
      }
      if (typeof value !== "string") return key;

      // Replace {{param}} placeholders
      if (params) {
        return value.replace(/\{\{(\w+)\}\}/g, (_, p: string) => {
          const replacement = params[p];
          return replacement != null ? String(replacement) : `{{${p}}}`;
        });
      }
      return value;
    },
    [messages],
  );

  const ctx = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, t, messages }),
    [locale, setLocale, t, messages],
  );

  return <I18nContext.Provider value={ctx}>{children}</I18nContext.Provider>;
};

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an <I18nProvider>");
  }
  return ctx;
}
