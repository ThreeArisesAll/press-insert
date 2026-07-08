import React, { createContext, useCallback, useContext, useMemo, useRef } from "react";
import i18next from "i18next";
import { initReactI18next, I18nextProvider } from "react-i18next";

import { zhCN } from "./zh-CN";
import { en } from "./en";
import { zhTW } from "./zh-TW";
import { ja } from "./ja";
import { ko } from "./ko";

export const SUPPORTED_LOCALES = ["zh-CN", "zh-TW", "en", "ja", "ko"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

const LOCALE_STORAGE_KEY = "press-insert-locale";
const LEGACY_PRESSINSERT_STORAGE_KEY = "pi.locale";

function detectSystemLocale(): SupportedLocale {
  if (typeof navigator === "undefined") return "en";
  const nav = (navigator.language || "").toLowerCase();
  if (nav.startsWith("zh")) {
    if (nav.includes("hant") || nav.includes("tw") || nav.includes("hk") || nav.includes("mo")) return "zh-TW";
    return "zh-CN";
  }
  if (nav.startsWith("ja")) return "ja";
  if (nav.startsWith("ko")) return "ko";
  return "en";
}

function getStoredLocale(): SupportedLocale | null {
  if (typeof window === "undefined") return null;
  const raw =
    window.localStorage.getItem(LOCALE_STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_PRESSINSERT_STORAGE_KEY);
  if (raw === "zh-CN" || raw === "zh-TW" || raw === "en" || raw === "ja" || raw === "ko") return raw;
  return null;
}

function persistLocale(locale: SupportedLocale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    window.localStorage.removeItem(LEGACY_PRESSINSERT_STORAGE_KEY);
  } catch {}
}

const initialLng: SupportedLocale = getStoredLocale() ?? detectSystemLocale();

const i18n = i18next.createInstance();
i18n
  .use(initReactI18next)
  .init({
    resources: {
      "zh-CN": { translation: zhCN },
      "zh-TW": { translation: zhTW },
      en: { translation: en },
      ja: { translation: ja },
      ko: { translation: ko },
    },
    lng: initialLng,
    fallbackLng: "en",
    supportedLngs: SUPPORTED_LOCALES as unknown as string[],
    partialBundledLanguages: true,
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });

export default i18n;

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  messages: Record<string, any>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = React.useState<SupportedLocale>(
    () => (i18n.language as SupportedLocale) || initialLng,
  );

  const prevLocaleRef = useRef(locale);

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

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an <I18nProvider>");
  }
  return ctx;
}
