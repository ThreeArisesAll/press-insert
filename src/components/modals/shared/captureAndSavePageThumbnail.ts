import { invoke } from "@tauri-apps/api/core";

/**
 * Captures a screenshot of the given URL and persists it as a thumbnail
 * via the backend-direct `capture_and_save_url_thumbnail` command. PNG
 * bytes never cross the IPC boundary — the frontend only sends the URL
 * and receives the saved file path.
 */
export async function captureAndSavePageThumbnail(url: string): Promise<string> {
  return await invoke<string>("capture_and_save_url_thumbnail", { input: { url } });
}
