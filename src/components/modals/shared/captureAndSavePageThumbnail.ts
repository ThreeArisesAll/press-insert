import { invoke } from "@tauri-apps/api/core";
import { savePageThumbnail } from "../../../api";

export async function captureAndSavePageThumbnail(url: string): Promise<string> {
  const result = await invoke<{ png_bytes: number[]; url: string }>("capture_page_screenshot", { input: { url } });
  const uint8Array = new Uint8Array(result.png_bytes);
  const blob = new Blob([uint8Array], { type: "image/png" });
  const file = new File([blob], "page_screenshot.png", { type: "image/png" });
  return await savePageThumbnail(file);
}
