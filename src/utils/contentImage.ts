import { invoke } from "@tauri-apps/api/core";

interface SaveContentFileInput {
  file_name: string | null;
  bytes: number[];
}

export async function saveContentFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("save_content_file", {
    input: { file_name: file.name || null, bytes } as SaveContentFileInput,
  });
}

/** Validates that the file exists and returns its canonical absolute path (no copy). */
export async function saveContentFilePath(filePath: string): Promise<string> {
  return invoke<string>("save_content_file_path", { input: { file_path: filePath } });
}

export function revokeBlobUrl(url: string | null | undefined): void {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
