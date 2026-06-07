import { CONTENT_TYPE } from "../../../constants/contentType";
import type { Content } from "../../../types";
import { saveContentMediaFile, replaceContentMediaFile } from "../../../utils/contentImage";
import { contentTypeRegistry } from "../../../utils/contentTypeRegistry";

type ContentType = Content["content_type"];

export type PersistedMediaPaths = { imagePath: string | null; videoPath: string | null; audioPath: string | null };

export type ContentInputBase = {
  text_value: string | null;
  image_path: string | null;
  video_path: string | null;
  audio_path: string | null;
  note_text: string | null;
  url_value: string | null;
  thumbnail_path: string | null;
};

/**
 * Map a Content mediaPathField to the corresponding PersistedMediaPaths key.
 */
function getPersistedPathKey(mediaPathField: string): keyof PersistedMediaPaths | null {
  switch (mediaPathField) {
    case "image_path":
      return "imagePath";
    case "video_path":
      return "videoPath";
    case "audio_path":
      return "audioPath";
    default:
      return null;
  }
}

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
    image_path: null,
    video_path: null,
    audio_path: null,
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
  if (def?.mediaPathField) {
    const pathKey = getPersistedPathKey(def.mediaPathField);
    if (pathKey) {
      const pathValue = persistedPaths[pathKey];
      // Use type assertion to assign to the correct ContentInputBase field
      (base as Record<string, string | null>)[def.mediaPathField] = pathValue;
    }
  }

  return base;
}

type PersistMediaFilesParams = {
  contentType: ContentType;
  isDesktopApp: boolean;
  mode: "create" | "edit";
  contentId?: number;
  existingPaths?: PersistedMediaPaths;
  selectedFiles: { image: File | null; video: File | null; audio: File | null };
  previewUrls: { image: string; video: string; audio: string };
};

/**
 * Persist media files for content creation or editing.
 *
 * In create mode, returns `null` to signal that the submit should be aborted
 * (e.g. missing preview URL or file, or save failure).
 * In edit mode, always returns a result — falling back to existing paths
 * when no new file is selected.
 */
export async function persistMediaFiles(params: PersistMediaFilesParams): Promise<PersistedMediaPaths | null> {
  const { contentType, isDesktopApp, mode, selectedFiles, previewUrls } = params;

  const result: PersistedMediaPaths =
    mode === "edit" && params.existingPaths ?
      { ...params.existingPaths }
    : { imagePath: null, videoPath: null, audioPath: null };

  // Only persist files for types with file picker support (image, video, audio).
  // Other media types (url, pdf) don't use the file picker flow.
  if (contentType !== CONTENT_TYPE.IMAGE && contentType !== CONTENT_TYPE.VIDEO && contentType !== CONTENT_TYPE.AUDIO) {
    return result;
  }

  const mediaType = contentType;
  const file = selectedFiles[mediaType];
  const previewUrl = previewUrls[mediaType];
  const pathKey = `${mediaType}Path` as keyof PersistedMediaPaths;

  if (mode === "create") {
    if (!previewUrl) return null;
    if (isDesktopApp) {
      if (!file) return null;
      try {
        result[pathKey] = await saveContentMediaFile(file, mediaType);
      } catch (error) {
        console.error(`Failed to persist ${mediaType} file:`, error);
        return null;
      }
    } else {
      result[pathKey] = mediaType === CONTENT_TYPE.IMAGE ? previewUrl : file?.name || mediaType;
    }
  } else {
    if (!file) return result;
    if (isDesktopApp) {
      result[pathKey] = await replaceContentMediaFile(params.contentId!, file, mediaType);
    } else {
      result[pathKey] = mediaType === CONTENT_TYPE.IMAGE ? previewUrl : file.name || mediaType;
    }
  }

  return result;
}
