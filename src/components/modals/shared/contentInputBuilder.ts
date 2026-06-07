import { CONTENT_TYPE } from "../../../constants/contentType";
import type { Content } from "../../../types";
import { saveContentMediaFile, replaceContentMediaFile } from "../../../utils/contentImage";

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

export function buildContentInputBase(
  contentType: ContentType,
  textContent: string,
  noteText: string,
  persistedPaths: PersistedMediaPaths,
  urlFields?: { urlValue: string | null; thumbnailPath: string | null },
): ContentInputBase {
  const trimmedNoteText = noteText.trim() || null;

  switch (contentType) {
    case CONTENT_TYPE.TEXT:
      return {
        text_value: textContent,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case CONTENT_TYPE.IMAGE:
      return {
        text_value: null,
        image_path: persistedPaths.imagePath,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case CONTENT_TYPE.VIDEO:
      return {
        text_value: null,
        image_path: null,
        video_path: persistedPaths.videoPath,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case CONTENT_TYPE.AUDIO:
      return {
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: persistedPaths.audioPath,
        note_text: trimmedNoteText,
        url_value: null,
        thumbnail_path: null,
      };
    case CONTENT_TYPE.URL:
      return {
        text_value: null,
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: trimmedNoteText,
        url_value: urlFields?.urlValue ?? null,
        thumbnail_path: urlFields?.thumbnailPath ?? null,
      };
  }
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
