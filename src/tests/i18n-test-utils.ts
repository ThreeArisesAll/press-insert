/**
 * i18n Test Utilities
 *
 * Exports a pre-configured `t()` function (English) and the `messages` object
 * for use in tests that need to match i18n-translated strings.
 *
 * Usage:
 *   import { t } from "../i18n-test-utils";
 *   screen.getByRole("button", { name: t("contentItem.toggleStarStatusTooltip") })
 */
import { en } from "../i18n/en";

/** The English messages object used by the t() function. */
export const messages = en;

/**
 * Resolve an i18n dot-path key against the English messages object.
 *
 * Supports:
 *   - Dot-path navigation: `t("common.cancel")` → `"Cancel"`
 *   - Template variable replacement: `t("app.version", { version: "1.0.0" })` → `"v1.0.0"`
 *
 * @param key - Dot-separated key path (e.g. "common.cancel")
 * @param params - Optional map of `{{xxx}}` placeholder values
 * @returns The resolved string, or `key` itself if navigation fails or value is not a string
 */
export function t(key: string, params?: Record<string, string>): string {
  const keys = key.split(".");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let value: any = messages;

  for (const k of keys) {
    if (typeof value !== "object" || value === null) {
      return key;
    }
    value = value[k];
    if (value === undefined) {
      return key;
    }
  }

  if (typeof value !== "string") {
    return key;
  }

  if (params) {
    return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
      params[name] !== undefined ? params[name] : `{{${name}}}`,
    );
  }

  return value;
}
