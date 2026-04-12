export interface AnalyticsEventParams {
  [key: string]: string | number | boolean | null | undefined;
}

type UtmParamKey =
  | "utm_source"
  | "utm_medium"
  | "utm_campaign"
  | "utm_term"
  | "utm_content";

type StoredUtmParams = Partial<Record<UtmParamKey, string>>;

const UTM_PARAM_KEYS: UtmParamKey[] = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
];

const ATTRIBUTED_EVENT_NAMES = new Set([
  "download_click",
  "checkout_start",
  "checkout_success",
  "checkout_start_failed",
  "checkout_failed_view",
  "checkout_cancelled_view",
  "outbound_click",
]);
const FIRST_TOUCH_UTM_STORAGE_KEY = "pi_first_touch_utm_v1";
const SESSION_ID_STORAGE_KEY = "pi_session_id_v1";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export const initializeAttribution = (search = "") => {
  if (typeof window === "undefined") {
    return;
  }

  ensureSessionId();
  captureFirstTouchUtm(search);
};

export const trackEvent = (eventName: string, params: AnalyticsEventParams = {}) => {
  if (typeof window === "undefined" || !window.gtag) {
    return;
  }

  initializeAttribution(window.location.search);

  const contextParams = ATTRIBUTED_EVENT_NAMES.has(eventName) ? getAttributionParams() : {};
  const cleanParams = Object.fromEntries(
    Object.entries({ ...params, ...contextParams }).filter(([, value]) => value !== undefined),
  );

  window.gtag("event", eventName, cleanParams);
};

const getAttributionParams = (): AnalyticsEventParams => {
  const sessionId = ensureSessionId();
  const storedUtm = getStoredFirstTouchUtm();

  return {
    session_id: sessionId,
    ...storedUtm,
  };
};

const captureFirstTouchUtm = (search: string) => {
  const existing = getStoredFirstTouchUtm();
  if (Object.keys(existing).length > 0) {
    return;
  }

  const incoming = extractUtmFromSearch(search);
  if (Object.keys(incoming).length === 0) {
    return;
  }

  setLocalStorageItem(FIRST_TOUCH_UTM_STORAGE_KEY, JSON.stringify(incoming));
};

const extractUtmFromSearch = (search: string): StoredUtmParams => {
  const query = search.startsWith("?") ? search.slice(1) : search;
  const queryParams = new URLSearchParams(query);

  return UTM_PARAM_KEYS.reduce<StoredUtmParams>((result, key) => {
    const value = queryParams.get(key)?.trim();
    if (!value) {
      return result;
    }

    result[key] = value;
    return result;
  }, {});
};

const getStoredFirstTouchUtm = (): StoredUtmParams => {
  const rawValue = getLocalStorageItem(FIRST_TOUCH_UTM_STORAGE_KEY);
  if (!rawValue) {
    return {};
  }

  try {
    const parsed = JSON.parse(rawValue) as Record<string, unknown>;

    return UTM_PARAM_KEYS.reduce<StoredUtmParams>((result, key) => {
      const value = parsed[key];
      if (typeof value === "string" && value.trim().length > 0) {
        result[key] = value;
      }
      return result;
    }, {});
  } catch {
    return {};
  }
};

const ensureSessionId = (): string | undefined => {
  const existing = getLocalStorageItem(SESSION_ID_STORAGE_KEY);
  if (existing) {
    return existing;
  }

  const generated = createSessionId();
  if (!generated) {
    return undefined;
  }

  setLocalStorageItem(SESSION_ID_STORAGE_KEY, generated);
  return generated;
};

const createSessionId = (): string | undefined => {
  if (typeof window === "undefined") {
    return undefined;
  }

  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }

  return `session_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

const getLocalStorageItem = (key: string): string | null => {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const setLocalStorageItem = (key: string, value: string): void => {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage write errors to keep analytics non-blocking.
  }
};
