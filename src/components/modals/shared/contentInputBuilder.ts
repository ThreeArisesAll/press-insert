import { CONTENT_TYPE } from "../../../constants/contentType";
import { probeVideoCodec } from "../../../lib/ipc";
import { useNotificationStore } from "../../../store";
import type { Content } from "../../../types";
import { saveContentFile, saveContentFilePath } from "../../../utils/contentImage";
import { contentTypeRegistry } from "../../../utils/contentTypeRegistry";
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
  const trimmedNoteText = noteText.trim() || null;
  const def = contentTypeRegistry.get(contentType);

  const base: ContentInputBase = {
    text_value: null,
    file_path: null,
    note_text: trimmedNoteText,
    url_value: null,
    thumbnail_path: null,
  };

  if (def?.displayValueField === "text_value") {
    base.text_value = textContent;
  } else if (def?.displayValueField === "url_value") {
    base.url_value = urlFields?.urlValue ?? null;
    base.thumbnail_path = urlFields?.thumbnailPath ?? null;
  }

  if (def?.mediaPathField === "file_path") {
    base.file_path = persistedPaths.filePath;
  }

  return base;
}

type PersistMediaFilesParams = {
  contentType: ContentType;
  mode: "create" | "edit";
  contentId?: number;
  existingPaths?: PersistedMediaPaths;
  selectedFile: File | null;
  filePath: string;
  tauriFilePath?: string;
};

export async function persistMediaFiles(params: PersistMediaFilesParams): Promise<PersistedMediaPaths | null> {
  const { contentType, mode, selectedFile, filePath, tauriFilePath } = params;

  const result: PersistedMediaPaths =
    mode === "edit" && params.existingPaths ? { ...params.existingPaths } : { filePath: null };

  if (contentType !== CONTENT_TYPE.FILE) {
    return result;
  }

  if (mode === "create") {
    if (!selectedFile && !tauriFilePath) return null;
    try {
      result.filePath = tauriFilePath ? await saveContentFilePath(tauriFilePath) : await saveContentFile(selectedFile!);
    } catch (error) {
      console.error("Failed to persist file:", error);
      return null;
    }
  } else {
    if (!selectedFile && !tauriFilePath) return result;
    try {
      result.filePath = tauriFilePath ? await saveContentFilePath(tauriFilePath) : await saveContentFile(selectedFile!);
    } catch (error) {
      console.error("Failed to persist file:", error);
      return result;
    }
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
  } catch {}
}
