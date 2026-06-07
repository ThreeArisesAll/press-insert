/**
 * Content Management API
 */

import { invoke } from "@tauri-apps/api/core";
import type { Content, SetContentTagsResult, ContentId, LibraryId } from "../types";
import { asContentId } from "../types";
import { filterContentsForSearch, getSearchResultsSortMode } from "../utils/contentSearch";
import { getLibraries } from "./libraries";
import type { ContentPositionUpdateItem } from "./types";

type ContentEditableFields = Pick<
  Content,
  "text_value" | "image_path" | "video_path" | "audio_path" | "note_text" | "url_value" | "thumbnail_path"
>;

type ContentUpdateFields = Partial<ContentEditableFields & Pick<Content, "is_starred" | "position" | "rapid_id">>;

const CONTENT_EDITABLE_FIELD_KEYS: Array<keyof ContentEditableFields> = [
  "text_value",
  "image_path",
  "video_path",
  "audio_path",
  "note_text",
  "url_value",
  "thumbnail_path",
];

function isNotFoundErrorMessage(message: string): boolean {
  const normalizedMessage = message.toLowerCase();
  return normalizedMessage.includes("not found") || normalizedMessage.includes("no rows");
}

function hasEditableContentUpdates(updates: ContentUpdateFields): boolean {
  return CONTENT_EDITABLE_FIELD_KEYS.some((key) => updates[key] !== undefined);
}

function buildContentUpdateInput(
  id: ContentId,
  latest: Content,
  updates: ContentUpdateFields,
): { id: ContentId } & ContentEditableFields {
  return {
    id,
    text_value: updates.text_value ?? latest.text_value,
    image_path: updates.image_path ?? latest.image_path,
    video_path: updates.video_path ?? latest.video_path,
    audio_path: updates.audio_path ?? latest.audio_path,
    note_text: updates.note_text ?? latest.note_text,
    url_value: updates.url_value ?? latest.url_value,
    thumbnail_path: updates.thumbnail_path ?? latest.thumbnail_path,
  };
}

async function getRequiredContent(id: ContentId): Promise<Content> {
  const content = await getContent(id);
  if (!content) {
    throw new Error(`Content ${id} not found`);
  }
  return content;
}

export async function getContents(libraryId: LibraryId): Promise<Content[]> {
  return invoke<Content[]>("get_contents", { libraryId });
}

export async function getContentsBulk(libraryIds: LibraryId[]): Promise<Content[]> {
  if (libraryIds.length === 0) {
    return [];
  }
  return invoke<Content[]>("get_contents_bulk", { input: { library_ids: libraryIds } });
}

export async function getContent(id: ContentId): Promise<Content | null> {
  try {
    return await invoke<Content>("get_content", { id });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isNotFoundErrorMessage(message)) {
      return null;
    }
    throw error;
  }
}

export async function createContent(
  libraryId: LibraryId,
  contentType: Content["content_type"],
  textValue: string | null,
  imagePath: string | null,
  noteText: string | null = null,
  videoPath: string | null = null,
  audioPath: string | null = null,
  urlValue: string | null = null,
  thumbnailPath: string | null = null,
): Promise<Content> {
  return invoke<Content>("create_content", {
    input: {
      library_id: libraryId,
      content_type: contentType,
      text_value: textValue,
      image_path: imagePath,
      video_path: videoPath,
      audio_path: audioPath,
      note_text: noteText,
      url_value: urlValue,
      thumbnail_path: thumbnailPath,
    },
  });
}

export async function updateContent(id: ContentId, updates: ContentUpdateFields): Promise<Content> {
  let latest = await getRequiredContent(id);

  if (hasEditableContentUpdates(updates)) {
    latest = await invoke<Content>("update_content", { input: buildContentUpdateInput(id, latest, updates) });
  }

  if (updates.is_starred !== undefined) {
    latest = await invoke<Content>("update_content_starred", { input: { id, is_starred: updates.is_starred } });
  }

  if (updates.position !== undefined) {
    await invoke<void>("update_content_position", { input: { id, position: updates.position } });
    latest = { ...latest, position: updates.position };
  }

  if (updates.rapid_id !== undefined) {
    latest = await updateContentRapidId(id, updates.rapid_id);
  }

  return latest;
}

export async function updateContentRapidId(id: ContentId, rapidId: number): Promise<Content> {
  return invoke<Content>("update_content_rapid_id", { input: { id, rapid_id: rapidId } });
}

export async function setContentTags(id: ContentId, tags: string[]): Promise<SetContentTagsResult> {
  return invoke<SetContentTagsResult>("set_content_tags", { input: { id, tags } });
}

export async function deleteContent(id: ContentId): Promise<void> {
  return invoke<void>("delete_content", { id });
}

export async function clearLibraryContents(libraryId: LibraryId): Promise<void> {
  return invoke<void>("clear_library_contents", { libraryId });
}

export async function moveContentToLibrary(contentId: ContentId, newLibraryId: LibraryId): Promise<Content> {
  return invoke<Content>("move_content_to_library", { input: { content_id: contentId, new_library_id: newLibraryId } });
}

export async function reorderContents(contentIds: ContentId[]): Promise<void> {
  await Promise.all(
    contentIds.map((id, index) => invoke<void>("update_content_position", { input: { id, position: index } })),
  );
}

export async function updateContentsPositions(
  libraryId: LibraryId,
  positions: ContentPositionUpdateItem[],
): Promise<void> {
  return invoke<void>("update_contents_positions", { input: { library_id: libraryId, positions } });
}

export async function toggleContentStar(id: ContentId): Promise<Content> {
  const content = await getRequiredContent(id);

  return invoke<Content>("update_content_starred", { input: { id, is_starred: !content.is_starred } });
}

export async function savePageThumbnail(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = Array.from(new Uint8Array(buffer));

  return invoke<string>("save_page_thumbnail", { input: { file_name: file.name || null, bytes } });
}

export async function updateContentThumbnail(id: ContentId, thumbnailPath: string | null): Promise<Content> {
  return invoke<Content>("update_content_thumbnail", { input: { id, thumbnail_path: thumbnailPath } });
}

/**
 * Search content
 */
export async function searchContents(query: string, libraryId?: LibraryId): Promise<Content[]> {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    return [];
  }

  if (libraryId !== undefined) {
    const libraryContents = await getContents(libraryId);
    return filterContentsForSearch(
      libraryContents,
      {
        query: normalizedQuery,
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: libraryId,
        matchRapidId: true,
      },
      new Map(),
      { mode: getSearchResultsSortMode("current") },
    );
  }

  const libraries = await getLibraries();
  const libraryNamesById = new Map(libraries.map((library) => [library.id, library.name]));
  const libraryOrderById = new Map(libraries.map((library) => [library.id, library.position]));
  const contentChunks = await Promise.all(libraries.map((library) => getContents(library.id)));

  return filterContentsForSearch(
    contentChunks.flat(),
    {
      query: normalizedQuery,
      scope: "global",
      contentTypes: [],
      selectedTags: [],
      selectedLibraryId: null,
      matchRapidId: true,
    },
    libraryNamesById,
    { libraryOrderById, mode: getSearchResultsSortMode("global") },
  );
}
