import { invoke } from "@tauri-apps/api/core";

export async function captureAndSavePageThumbnail(url: string): Promise<string> {
  return await invoke<string>("capture_and_save_url_thumbnail", { input: { url } });
}
