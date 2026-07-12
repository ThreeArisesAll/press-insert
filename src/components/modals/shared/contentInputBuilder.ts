import { CONTENT_TYPE } from "../../../constants/contentType";
import { probeVideoCodec } from "../../../lib/ipc";
import { useNotificationStore } from "../../../store";
import type { Content } from "../../../types";
import { saveContentFile, saveContentFilePath } from "../../../utils/contentFile";
import { VIDEO_EXTENSIONS } from "../../../utils/videoCompatibility";

type ContentType = Content["content_type"];

export type PersistedMediaPaths = { filePath: string | null };

export type ContentInputBase = {
  text_value: string | null;
  file_path: string | null;
  note_text: string | null;
  url_value: string | null;
  thumbnail_path: string | null;
};

export function buildContentInputBase(
  contentType: ContentType,
  textContent: string,
  noteText: string,
  persistedPaths: PersistedMediaPaths,
  urlFields?: { urlValue: string | null; thumbnailPath: string | null },
): ContentInputBase {
  const base: ContentInputBase = {
    text_value: null,
    file_path: null,
    note_text: noteText.trim() || null,
    url_value: null,
    thumbnail_path: null,
  };

  switch (contentType) {
    case CONTENT_TYPE.TEXT:
      base.text_value = textContent;
      break;
    case CONTENT_TYPE.URL:
      base.url_value = urlFields?.urlValue ?? null;
      base.thumbnail_path = urlFields?.thumbnailPath ?? null;
      break;
    case CONTENT_TYPE.FILE:
      base.file_path = persistedPaths.filePath;
      break;
  }

  return base;
}

type PersistMediaFilesParams = {
  contentType: ContentType;
  mode: "create" | "edit";
  existingPaths?: PersistedMediaPaths;
  selectedFile: File | null;
  tauriFilePath?: string;
};

export async function persistMediaFiles(params: PersistMediaFilesParams): Promise<PersistedMediaPaths | null> {
  const { contentType, mode, selectedFile, tauriFilePath, existingPaths } = params;

  const result: PersistedMediaPaths = mode === "edit" && existingPaths ? { ...existingPaths } : { filePath: null };

  if (contentType !== CONTENT_TYPE.FILE) return result;
  if (!selectedFile && !tauriFilePath) return mode === "create" ? null : result;

  try {
    result.filePath = tauriFilePath ? await saveContentFilePath(tauriFilePath) : await saveContentFile(selectedFile!);
  } catch (error) {
    console.error("Failed to persist file:", error);
    return mode === "create" ? null : result;
  }

  if (result.filePath && tauriFilePath) {
    await probeAndNotifyVideoWarnings(tauriFilePath);
  }

  return result;
}

async function probeAndNotifyVideoWarnings(filePath: string): Promise<void> {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  if (!VIDEO_EXTENSIONS.has(ext)) return;
  try {
    const probe = await probeVideoCodec(filePath);
    if (probe.warnings.length > 0) {
      useNotificationStore
        .getState()
        .enqueue({ message: probe.warnings.map((w) => w.message).join("\n"), type: "info" });
    }
  } catch {} // ponytail: probe failure shouldn't block save
}
