/**
 * Library-related constants
 */

import type { Library } from "../types";

/** Library type values - single source of truth */
export const LIBRARY_TYPE = { CLIPBOARD: "clipboard" as const, CUSTOM: "custom" as const } as const satisfies Record<
  string,
  Library["library_type"]
>;

/** Individual type constants for convenience */
export const LIBRARY_TYPE_CLIPBOARD: Library["library_type"] = "clipboard";
export const LIBRARY_TYPE_CUSTOM: Library["library_type"] = "custom";
