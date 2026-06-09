import { CONTENT_TYPE } from "../../../constants/contentType";
import type { Content } from "../../../types";
import { saveContentFile, replaceContentFile, saveContentFilePath } from "../../../utils/contentImage";
import { contentTypeRegistry } from "../../../utils/contentTypeRegistry";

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

  // Default: all null
  const base: ContentInputBase = {
    text_value: null,
    file_path: null,
    note_text: trimmedNoteText,
    url_value: null,
    thumbnail_path: null,
  };

  // Fill the display value field (text_value for TEXT, url_value for URL)
  if (def?.displayValueField === "text_value") {
    base.text_value = textContent;
  } else if (def?.displayValueField === "url_value") {
    base.url_value = urlFields?.urlValue ?? null;
    base.thumbnail_path = urlFields?.thumbnailPath ?? null;
  }

  // Fill the media path field from persisted paths
  if (def?.mediaPathField === "file_path") {
    base.file_path = persistedPaths.filePath;
  }

  return base;
}

type PersistMediaFilesParams = {
  contentType: ContentType;
  isDesktopApp: boolean;
  mode: "create" | "edit";
  contentId?: number;
  existingPaths?: PersistedMediaPaths;
  selectedFile: File | null;
  filePath: string;
  /** Real filesystem path from Tauri's native file dialog. When set, the
   *  reference strategy is used — the path is validated and stored without
   *  copying the file into the app data directory. */
  tauriFilePath?: string;
};

/**
 * Persist media files for content creation or editing.
 *
 * In create mode, returns `null` to signal that the submit should be aborted
 * (e.g. missing file or save failure).
 * In edit mode, always returns a result — falling back to existing paths
 * when no new file is selected.
 */
export async function persistMediaFiles(params: PersistMediaFilesParams): Promise<PersistedMediaPaths | null> {
  const { contentType, isDesktopApp, mode, selectedFile, filePath, tauriFilePath } = params;

  const result: PersistedMediaPaths =
    mode === "edit" && params.existingPaths ? { ...params.existingPaths } : { filePath: null };

  // Only persist files for file type
  if (contentType !== CONTENT_TYPE.FILE) {
    return result;
  }

  if (mode === "create") {
    if (isDesktopApp) {
      if (!selectedFile && !tauriFilePath) return null;
      try {
        result.filePath =
          tauriFilePath ? await saveContentFilePath(tauriFilePath) : await saveContentFile(selectedFile!);
      } catch (error) {
        console.error("Failed to persist file:", error);
        return null;
      }
    } else {
      result.filePath = selectedFile ? selectedFile.name : filePath || null;
    }
  } else {
    // Edit mode: only persist when a new file was selected
    if (!selectedFile && !tauriFilePath) return result;
    if (isDesktopApp) {
      try {
        result.filePath =
          tauriFilePath ? await saveContentFilePath(tauriFilePath) : await saveContentFile(selectedFile!);
      } catch (error) {
        console.error("Failed to persist file:", error);
        return result;
      }
    } else {
      result.filePath = selectedFile?.name || filePath;
    }
  }

  return result;
}
