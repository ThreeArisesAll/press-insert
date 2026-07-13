import { invoke } from "@tauri-apps/api/core";

export async function saveContentFilePath(filePath: string): Promise<string> {
  return invoke<string>("save_content_file_path", { input: { file_path: filePath } });
}

export function revokeBlobUrl(url: string | null | undefined): void {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
