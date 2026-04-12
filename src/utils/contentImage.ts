import { invoke } from '@tauri-apps/api/core';

interface SaveContentImageInput {
  file_name: string | null;
  bytes: number[];
}

export async function saveContentImageFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>('save_content_image', {
    input: {
      file_name: file.name || null,
      bytes,
    } as SaveContentImageInput,
  });
}

export async function saveContentVideoFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>('save_content_video', {
    input: {
      file_name: file.name || null,
      bytes,
    } as SaveContentImageInput,
  });
}

export async function saveContentAudioFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>('save_content_audio', {
    input: {
      file_name: file.name || null,
      bytes,
    } as SaveContentImageInput,
  });
}

export function revokeBlobUrl(url: string | null | undefined): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}
