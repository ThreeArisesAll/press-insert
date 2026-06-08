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

/**
 * Atomically replace a content's file.
 *
 * This combines file write, database update, and old file cleanup into a
 * single atomic operation, preventing orphan files and data inconsistency.
 *
 * @param contentId - The ID of the content to replace file for
 * @param file - The new file
 * @returns The absolute path of the newly persisted file
 */
export async function replaceContentFile(contentId: number, file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("replace_content_file", {
    input: { content_id: contentId, file_data: bytes, file_name: file.name || null },
  });
}

/**
 * Save a file path without copying the file.
 * This is used when the user selects a file from their filesystem.
 * The function validates that the file exists and returns its canonical absolute path.
 *
 * @param filePath - The absolute path to the file
 * @returns The canonical absolute path of the file
 */
export async function saveContentFilePath(filePath: string): Promise<string> {
  return invoke<string>("save_content_file_path", { input: { file_path: filePath } });
}

export function revokeBlobUrl(url: string | null | undefined): void {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
