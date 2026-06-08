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
};

/**
 * Persist a file on desktop. Uses the "reference rather than embed" strategy
 * when the File object carries a real filesystem path (Tauri extends the
 * browser File with a `path` property), avoiding an unnecessary copy into
 * the app data directory. Falls back to copying bytes when no path is
 * available (e.g. clipboard-pasted data).
 */
async function persistDesktopFile(file: File): Promise<string> {
  // Tauri's webview injects the absolute filesystem path onto File objects
  // from <input type="file">. Use it to store a reference instead of a copy.
  const realPath = (file as { path?: string }).path;
  if (realPath && (realPath.startsWith("/") || /^[A-Za-z]:/.test(realPath))) {
    return saveContentFilePath(realPath);
  }
  return saveContentFile(file);
}

/**
 * Persist media files for content creation or editing.
 *
 * In create mode, returns `null` to signal that the submit should be aborted
 * (e.g. missing file or save failure).
 * In edit mode, always returns a result — falling back to existing paths
 * when no new file is selected.
 */
export async function persistMediaFiles(params: PersistMediaFilesParams): Promise<PersistedMediaPaths | null> {
  const { contentType, isDesktopApp, mode, selectedFile, filePath } = params;

  const result: PersistedMediaPaths =
    mode === "edit" && params.existingPaths ? { ...params.existingPaths } : { filePath: null };

  // Only persist files for file type
  if (contentType !== CONTENT_TYPE.FILE) {
    return result;
  }

  if (mode === "create") {
    if (isDesktopApp) {
      if (!selectedFile) return null;
      try {
        result.filePath = await persistDesktopFile(selectedFile);
      } catch (error) {
        console.error("Failed to persist file:", error);
        return null;
      }
    } else {
      result.filePath = selectedFile ? selectedFile.name : filePath || null;
    }
  } else {
    if (!selectedFile) return result;
    if (isDesktopApp) {
      result.filePath = await persistDesktopFile(selectedFile);
    } else {
      result.filePath = selectedFile.name || filePath;
    }
  }

  return result;
}
