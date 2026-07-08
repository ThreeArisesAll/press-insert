import { convertFileSrc } from "@tauri-apps/api/core";

const URL_SCHEME = /^(https?:|data:(?:image|video|audio)\/|blob:|asset:|tauri:|file:|pi-media:)/i;
const LOCAL_PATH = /^(?:\/|[a-zA-Z]:[\\/]|\\\\)/;

export function resolveMediaSrc(imagePath: string): string {
  if (!imagePath || URL_SCHEME.test(imagePath) || !LOCAL_PATH.test(imagePath)) {
    return imagePath;
  }
  try {
    return convertFileSrc(imagePath, "pi-media");
  } catch {
    return imagePath;
  }
}
