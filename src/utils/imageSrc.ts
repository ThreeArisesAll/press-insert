import { convertFileSrc as tauriConvertFileSrc } from "@tauri-apps/api/core";
import { isTauriEnvironment } from "./tauriEnvironment";

const URL_SCHEME_PATTERN = /^(https?:|data:(?:image|video|audio)\/|blob:|asset:|tauri:|file:)/i;
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_PATH_PATTERN = /^\\\\/;
const IMAGE_SRC_CACHE = new Map<string, string>();

function isLikelyLocalAbsolutePath(imagePath: string): boolean {
  return (
    imagePath.startsWith("/") ||
    WINDOWS_ABSOLUTE_PATH_PATTERN.test(imagePath) ||
    WINDOWS_UNC_PATH_PATTERN.test(imagePath)
  );
}

export function resolveImageSrc(imagePath: string): string {
  if (!imagePath) {
    return imagePath;
  }

  if (URL_SCHEME_PATTERN.test(imagePath)) {
    return imagePath;
  }

  if (!isTauriEnvironment()) {
    return imagePath;
  }

  if (!isLikelyLocalAbsolutePath(imagePath)) {
    return imagePath;
  }

  try {
    const cached = IMAGE_SRC_CACHE.get(imagePath);
    if (cached) {
      return cached;
    }

    if (typeof tauriConvertFileSrc !== "function") {
      return imagePath;
    }
    const converted = tauriConvertFileSrc(imagePath);
    IMAGE_SRC_CACHE.set(imagePath, converted);
    return converted;
  } catch (error) {
    console.error("Failed to convert local image path to webview URL:", error);
    return imagePath;
  }
}

export function clearImageSrcCache(): void {
  IMAGE_SRC_CACHE.clear();
}
