import { invoke } from "@tauri-apps/api/core";
import { savePageThumbnail } from "../../../api/tauri";

/**
 * Captures a page screenshot via the backend, wraps the PNG bytes into a
 * `File`, and asks the backend to persist a thumbnail. Returns the persisted
 * thumbnail path.
 *
 * Shared by CreateContentModal (background auto-fetch) and EditContentModal
 * (manual "Fetch page thumbnail" button). The two callers diverge on what to
 * do with the returned path (create auto-persists it; edit updates local
 * state), but the capture-save sequence is identical.
 */
export async function captureAndSavePageThumbnail(url: string): Promise<string> {
  const result = await invoke<{ png_bytes: number[]; url: string }>("capture_page_screenshot", { input: { url } });
  const uint8Array = new Uint8Array(result.png_bytes);
  const blob = new Blob([uint8Array], { type: "image/png" });
  const file = new File([blob], "page_screenshot.png", { type: "image/png" });
  return await savePageThumbnail(file);
}
