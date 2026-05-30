import { invoke } from "@tauri-apps/api/core";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_AUDIO_BYTES } from "../constants/limits";

interface SaveContentImageInput {
  file_name: string | null;
  bytes: number[];
}

const MEDIA_SIZE_LIMITS: Record<string, number> = {
  image: MAX_IMAGE_BYTES,
  video: MAX_VIDEO_BYTES,
  audio: MAX_AUDIO_BYTES,
};

/** Known file extensions for each media type, used as MIME type fallback. */
const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".bmp",
  ".webp",
  ".svg",
  ".tiff",
  ".tif",
  ".ico",
  ".heic",
  ".heif",
  ".avif",
]);

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".avi", ".webm", ".mkv", ".wmv", ".flv", ".m4v", ".3gp", ".ogv"]);

const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a", ".wma", ".opus", ".aiff", ".alac"]);

const MEDIA_EXTENSIONS: Record<string, Set<string>> = {
  image: IMAGE_EXTENSIONS,
  video: VIDEO_EXTENSIONS,
  audio: AUDIO_EXTENSIONS,
};

export function validateMediaFile(file: File, mediaType: "image" | "video" | "audio"): string | null {
  const limit = MEDIA_SIZE_LIMITS[mediaType];
  if (!limit) {
    return null;
  }

  // --- MIME type validation ---
  const expectedMimePrefix = `${mediaType}/`;
  const fileType = file.type || "";
  let typeValid = false;

  if (fileType) {
    typeValid = fileType.startsWith(expectedMimePrefix);
  } else {
    // Fallback: check file extension when MIME type is unavailable
    // (e.g. files from certain macOS file systems)
    const fileName = file.name || "";
    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex >= 0) {
      const ext = fileName.slice(dotIndex).toLowerCase();
      typeValid = MEDIA_EXTENSIONS[mediaType]?.has(ext) ?? false;
    }
  }

  if (!typeValid) {
    const mediaName = mediaType.charAt(0).toUpperCase() + mediaType.slice(1);
    const detected = fileType || file.name?.split(".").pop() || "unknown";
    return `Invalid file type. Expected ${mediaName} file, but received "${detected}".`;
  }

  if (file.size > limit) {
    const sizeMB = (limit / (1024 * 1024)).toFixed(0);
    return `${mediaType.charAt(0).toUpperCase() + mediaType.slice(1)} file is too large. Maximum size is ${sizeMB} MB.`;
  }
  return null;
}

export async function saveContentImageFile(file: File): Promise<string> {
  const error = validateMediaFile(file, "image");
  if (error) {
    throw new Error(error);
  }
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("save_content_image", {
    input: { file_name: file.name || null, bytes } as SaveContentImageInput,
  });
}

export async function saveContentVideoFile(file: File): Promise<string> {
  const error = validateMediaFile(file, "video");
  if (error) {
    throw new Error(error);
  }
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("save_content_video", {
    input: { file_name: file.name || null, bytes } as SaveContentImageInput,
  });
}

export async function saveContentAudioFile(file: File): Promise<string> {
  const error = validateMediaFile(file, "audio");
  if (error) {
    throw new Error(error);
  }
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("save_content_audio", {
    input: { file_name: file.name || null, bytes } as SaveContentImageInput,
  });
}

/**
 * Atomically replace a content's media file.
 *
 * This combines file write, database update, and old file cleanup into a
 * single atomic operation, preventing orphan files and data inconsistency.
 *
 * @param contentId - The ID of the content to replace media for
 * @param file - The new media file (image, video, or audio)
 * @param mediaType - The type of media: "image", "video", or "audio"
 * @returns The absolute path of the newly persisted media file
 */
export async function replaceContentMediaFile(
  contentId: number,
  file: File,
  mediaType: "image" | "video" | "audio",
): Promise<string> {
  const error = validateMediaFile(file, mediaType);
  if (error) {
    throw new Error(error);
  }
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("replace_content_media", {
    input: { content_id: contentId, file_data: bytes, file_name: file.name || null, media_type: mediaType },
  });
}

export function revokeBlobUrl(url: string | null | undefined): void {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
