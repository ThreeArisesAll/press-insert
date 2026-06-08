/**
 * Read-then-write merge logic for content updates.
 *
 * Reads the latest content snapshot first, then applies partial updates
 * (editable fields, star, position, rapid_id) as separate backend calls.
 */

import type { Content, ContentId } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getContent, updateContentRapidId } from "../api/contents";
import { invoke } from "@tauri-apps/api/core";

type ContentEditableFields = Pick<
  Content,
  "text_value" | "image_path" | "video_path" | "audio_path" | "note_text" | "url_value" | "thumbnail_path"
>;

export type ContentUpdateFields = Partial<
  ContentEditableFields & Pick<Content, "is_starred" | "position" | "rapid_id">
>;

const CONTENT_EDITABLE_FIELD_KEYS: Array<keyof ContentEditableFields> = [
  "text_value",
  "image_path",
  "video_path",
  "audio_path",
  "note_text",
  "url_value",
  "thumbnail_path",
];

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

/**
 * Apply an AI result to an existing content item.
 *
 * For TEXT content, the AI result replaces text_value and note_text is kept.
 * For non-TEXT content, the AI result becomes note_text (or null if empty).
 *
 * Returns only the fields that changed (text_value, note_text, updated_at).
 */
export async function applyAiResultToContent(
  contentId: ContentId,
  content: Content,
  nextValue: string,
): Promise<Pick<Content, "text_value" | "note_text" | "updated_at">> {
  const nextTextValue = content.content_type === CONTENT_TYPE.TEXT ? nextValue : content.text_value;
  const nextNoteText =
    content.content_type === CONTENT_TYPE.TEXT ? (content.note_text ?? null)
    : nextValue.trim() ? nextValue
    : null;

  const updated = await invoke<Content>("update_content", {
    input: {
      id: contentId,
      text_value: nextTextValue,
      image_path: content.image_path ?? null,
      video_path: content.video_path ?? null,
      audio_path: content.audio_path ?? null,
      note_text: nextNoteText,
    },
  });

  return { text_value: updated.text_value, note_text: updated.note_text, updated_at: updated.updated_at };
}
