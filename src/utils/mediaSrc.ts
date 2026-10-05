import { convertFileSrc } from "@tauri-apps/api/core";

const MEDIA_URL = /^(https?:|data:(?:image|video|audio)\/|blob:|pi-media:)/i;
const LOCAL_PATH = /^(?:\/|[a-zA-Z]:[\\/]|\\\\)/;

export function resolveMediaSrc(path: string): string {
  if (!path || MEDIA_URL.test(path)) return path;
  if (LOCAL_PATH.test(path)) return convertFileSrc(path, "pi-media");
  // Relative application resources are allowed; arbitrary URL schemes are not.
  return /^[a-z][a-z0-9+.-]*:/i.test(path) ? "" : path;
}
