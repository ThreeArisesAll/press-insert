import type { Content, Library } from "../../types";

// Shared fixtures for search-order tests. Keep defaults stable so individual
// tests only need to override the fields that participate in a sort decision.
export function createTestContent(overrides: Partial<Content> = {}): Content {
  return {
    id: overrides.id ?? 1,
    rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? 1,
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

export function createTestLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: overrides.id ?? 1,
    name: overrides.name ?? "Library",
    library_type: overrides.library_type ?? "custom",
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

// These helpers mirror the runtime maps passed into search sorting so tests can
// focus on the tie-breaker under review instead of repeating map setup.
export function createLibraryNamesById(libraries: Array<Pick<Library, "id" | "name">>): Map<number, string> {
  return new Map(libraries.map((library) => [library.id, library.name]));
}

export function createLibraryOrderById(libraries: Array<Pick<Library, "id" | "position">>): Map<number, number> {
  return new Map(libraries.map((library) => [library.id, library.position]));
}
