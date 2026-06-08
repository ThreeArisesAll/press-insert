/**
 * File preview routing utilities
 *
 * Determines how to preview a file based on its extension or MIME type.
 */

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "bmp",
  "webp",
  "svg",
  "tiff",
  "tif",
  "ico",
  "heic",
  "heif",
  "avif",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "avi", "webm", "mkv", "wmv", "flv", "m4v", "3gp", "ogv"]);

const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "flac", "aac", "m4a", "wma", "opus", "aiff", "alac"]);

export type PreviewCategory = "image" | "video" | "audio" | "generic";

/**
 * Extract the file extension from a file path (without the dot, lowercased).
 */
export function getFileExtension(filePath: string): string {
  const dotIndex = filePath.lastIndexOf(".");
  if (dotIndex < 0) return "";
  return filePath.slice(dotIndex + 1).toLowerCase();
}

/**
 * Determine the preview category for a file based on its extension or MIME type.
 */
export function getPreviewCategory(filePath: string, mimeType?: string): PreviewCategory {
  if (mimeType) {
    if (mimeType.startsWith("image/")) return "image";
    if (mimeType.startsWith("video/")) return "video";
    if (mimeType.startsWith("audio/")) return "audio";
  }

  const ext = getFileExtension(filePath);
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (AUDIO_EXTENSIONS.has(ext)) return "audio";

  return "generic";
}

/**
 * Format a file size in bytes to a human-readable string.
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
