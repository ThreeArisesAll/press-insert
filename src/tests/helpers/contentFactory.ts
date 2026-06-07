import type { Content, Library } from "../../types";
import { asContentId, asLibraryId } from "../../types";

/**
 * Create a Content object with sensible defaults for tests.
 * All fields are overridable via the `overrides` parameter.
 */
export function createContent(overrides: Partial<Content> = {}): Content {
  return {
    id: overrides.id ?? asContentId(1),
    rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? asLibraryId(1),
    content_type: overrides.content_type ?? "text",
    text_value: overrides.text_value ?? "example",
    image_path: overrides.image_path ?? null,
    video_path: overrides.video_path ?? null,
    audio_path: overrides.audio_path ?? null,
    url_value: overrides.url_value ?? null,
    thumbnail_path: overrides.thumbnail_path ?? null,
    note_text: overrides.note_text ?? null,
    tags: overrides.tags ?? [],
    is_starred: overrides.is_starred ?? false,
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

/**
 * Create a Library object with sensible defaults for tests.
 * All fields are overridable via the `overrides` parameter.
 */
export function createLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: overrides.id ?? asLibraryId(1),
    name: overrides.name ?? "Library",
    library_type: overrides.library_type ?? "custom",
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}
