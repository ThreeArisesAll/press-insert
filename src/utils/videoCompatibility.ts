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

import { detectOS } from "../lib/detectOS";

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

// ponytail: detectOS() only returns "mac" | "win" — no "other" platform exists
const IS_MAC = detectOS() === "mac";

/**
 * Video container extensions decodable by the current platform's webview.
 * Must mirror `platform_supported_video_extensions()` in
 * src-tauri/src/file_utils.rs.
 */
export function platformSupportedVideoExtensions(): string[] {
  return IS_MAC ? ["mp4", "mov", "m4v"] : ["mp4", "mov", "m4v", "webm", "mkv", "avi"];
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
