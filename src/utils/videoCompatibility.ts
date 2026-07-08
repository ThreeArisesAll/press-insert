import { detectOS } from "../lib/detectOS";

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

// ponytail: module-level Set — avoids per-call array allocation from isPlatformPlayableVideo's hot path.
const PLAYABLE_EXTENSIONS = new Set<string>(
  detectOS() === "mac" ? ["mp4", "mov", "m4v"] : ["mp4", "mov", "m4v", "webm", "mkv", "avi"],
);

export function platformSupportedVideoExtensions(): string[] {
  return [...PLAYABLE_EXTENSIONS];
}

export function isPlatformPlayableVideo(extension: string): boolean {
  return PLAYABLE_EXTENSIONS.has(extension.toLowerCase());
}
