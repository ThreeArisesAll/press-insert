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

export function validateMediaFile(
  file: File,
  mediaType: "image" | "video" | "audio",
): string | null {
  const limit = MEDIA_SIZE_LIMITS[mediaType];
  if (!limit) {
    return null;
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
    input: {
      file_name: file.name || null,
      bytes,
    } as SaveContentImageInput,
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
    input: {
      file_name: file.name || null,
      bytes,
    } as SaveContentImageInput,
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
    input: {
      file_name: file.name || null,
      bytes,
    } as SaveContentImageInput,
  });
}

export function revokeBlobUrl(url: string | null | undefined): void {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
