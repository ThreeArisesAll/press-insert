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

const IS_MAC = detectOS() === "mac";

export function platformSupportedVideoExtensions(): string[] {
  return IS_MAC ? ["mp4", "mov", "m4v"] : ["mp4", "mov", "m4v", "webm", "mkv", "avi"];
}

export function isPlatformPlayableVideo(extension: string): boolean {
  if (!extension) return false;
  return platformSupportedVideoExtensions().includes(extension.toLowerCase());
}
