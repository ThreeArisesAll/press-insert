/**
 * Video extension knowledge — single source of truth shared with backend
 * `CANONICAL_VIDEO_EXTENSIONS` and `platform_supported_video_extensions()`
 * in src-tauri/src/file_utils.rs.
 *
 * Two distinct concepts:
 *   - `VIDEO_EXTENSIONS`: canonical "is this a video file?" set. Used for
 *     preview routing and clipboard filtering. Superset of platform-playable.
 *   - `platformSupportedVideoExtensions`: subset actually decodable by the
 *     current platform's webview. Used to decide whether to render `<video>`
 *     vs. fall back to "open in system".
 */

// Must mirror `CANONICAL_VIDEO_EXTENSIONS` in src-tauri/src/file_utils.rs.
export const VIDEO_EXTENSIONS = new Set<string>([
  "mp4",
  "mov",
  "m4v",
  "webm",
  "mkv",
  "avi",
  "wmv",
  "flv",
  "mpeg",
  "mpg",
  "ts",
  "3gp",
  "ogv",
]);

/**
 * Platform detection — Tauri exposes OS via `navigator.userAgent` in webview,
 * but the more reliable signal is `window.__TAURI_INTERNALS__` plus the
 * `os` plugin. To avoid an async import for a hot-path utility, we sniff
 * the userAgent which Tauri sets to "Macintosh" or "Windows NT".
 */
function detectPlatform(): "macos" | "windows" | "other" {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("macintosh") || ua.includes("mac os x")) return "macos";
  if (ua.includes("windows")) return "windows";
  return "other";
}

const PLATFORM_CACHE = detectPlatform();

/**
 * Video container extensions decodable by the current platform's webview.
 * Must mirror `platform_supported_video_extensions()` in
 * src-tauri/src/file_utils.rs.
 */
export function platformSupportedVideoExtensions(): string[] {
  switch (PLATFORM_CACHE) {
    case "macos":
      return ["mp4", "mov", "m4v"];
    case "windows":
      return ["mp4", "mov", "m4v", "webm", "mkv", "avi"];
    default:
      return ["mp4", "webm"];
  }
}

/**
 * Returns true if a video file with the given extension can be played
 * in the current platform's webview. Use this to gate `<video>` rendering.
 *
 * @param extension lowercase file extension without dot, e.g. "mp4"
 */
export function isPlatformPlayableVideo(extension: string): boolean {
  if (!extension) return false;
  return platformSupportedVideoExtensions().includes(extension.toLowerCase());
}
