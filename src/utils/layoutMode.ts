export type UiLayoutMode = "single" | "split";

/**
 * Shared cross-platform `pi.db` `settings` KV key (Windows WPF / Tauri / Swift macOS).
 * Values: `"single"` (default) | `"split"` (2-column card grid when width > 760px).
 */
export const UI_LAYOUT_MODE_SETTING_KEY = "ui_layout_mode";

/**
 * Containers at or below this CSS pixel width automatically fall back to single-column
 * even when the user's preferred layout mode is `"split"`, preventing card cramping.
 */
export const NARROW_SPLIT_LOCK_WIDTH_PX = 760;

export function isUiLayoutMode(value: unknown): value is UiLayoutMode {
  return value === "single" || value === "split";
}

/**
 * Parse a persisted `ui_layout_mode` setting string from `pi.db`.
 * Accepts `"split"`, `"twopane"`, `"two-pane"`, and `"two_pane"` for cross-platform parity.
 */
export function parseUiLayoutMode(raw: string | null | undefined): UiLayoutMode {
  if (!raw) {
    return "single";
  }

  switch (raw.trim().toLowerCase()) {
    case "split":
    case "twopane":
    case "two-pane":
    case "two_pane":
      return "split";
    default:
      return "single";
  }
}

export function isSplitWidthAllowed(widthPx: number): boolean {
  if (!Number.isFinite(widthPx) || widthPx <= 0) {
    return false;
  }
  return widthPx > NARROW_SPLIT_LOCK_WIDTH_PX;
}

export function resolveEffectiveLayoutMode(preferredMode: UiLayoutMode, widthPx: number): UiLayoutMode {
  return preferredMode === "split" && isSplitWidthAllowed(widthPx) ? "split" : "single";
}
