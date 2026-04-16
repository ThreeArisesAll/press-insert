import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Content, Library } from "../types";
import { searchContents } from "../api/tauri";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

function createContent(overrides: Partial<Content>): Content {
  return {
    id: overrides.id ?? 1,
    display_id: overrides.display_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? 1,
    content_type: overrides.content_type ?? "text",
    text_value: overrides.text_value ?? null,
    image_path: overrides.image_path ?? null,
    video_path: overrides.video_path ?? null,
    audio_path: overrides.audio_path ?? null,
    note_text: overrides.note_text ?? null,
    note_image_path: overrides.note_image_path ?? null,
    tags: overrides.tags ?? [],
    is_starred: overrides.is_starred ?? false,
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

function createLibrary(overrides: Partial<Library>): Library {
  return {
    id: overrides.id ?? 1,
    name: overrides.name ?? "Library",
    library_type: overrides.library_type ?? "custom",
    position: overrides.position ?? 0,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

describe("tauri API searchContents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns empty array and skips backend calls for empty query", async () => {
    const result = await searchContents("   ");

    expect(result).toEqual([]);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("matches by display ID when searching within one library", async () => {
    mockInvoke.mockResolvedValueOnce([
      createContent({ id: 1, display_id: 42, library_id: 10, text_value: "Alpha" }),
      createContent({ id: 2, display_id: 99, library_id: 10, text_value: "Beta" }),
    ] as Content[]);

    const result = await searchContents("42", 10);

    expect(mockInvoke).toHaveBeenCalledWith("get_contents", { libraryId: 10 });
    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("matches by fallback ID when display_id is missing", async () => {
    const legacyItem = createContent({ id: 7, library_id: 3, text_value: "Legacy content" });
    delete legacyItem.display_id;
    mockInvoke.mockResolvedValueOnce([legacyItem] as Content[]);

    const result = await searchContents("7", 3);

    expect(result.map((content) => content.id)).toEqual([7]);
  });

  it("searches across all libraries when no library ID is provided", async () => {
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: 1, name: "A" }),
        createLibrary({ id: 2, name: "B" }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({ id: 11, display_id: 11, library_id: 1, text_value: "Nope" }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({ id: 21, display_id: 256, library_id: 2, text_value: "Also nope" }),
      ] as Content[]);

    const result = await searchContents("256");

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_libraries");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "get_contents", { libraryId: 1 });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "get_contents", { libraryId: 2 });
    expect(result.map((content) => content.id)).toEqual([21]);
  });

  it("matches by library name when searching globally", async () => {
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: 1, name: "Work" }),
        createLibrary({ id: 2, name: "Assets" }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({ id: 11, display_id: 11, library_id: 1, text_value: "No match text" }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({ id: 21, display_id: 21, library_id: 2, text_value: "No match text" }),
      ] as Content[]);

    const result = await searchContents("assets");

    expect(result.map((content) => content.id)).toEqual([21]);
  });

  it("propagates backend errors", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("db unavailable"));

    await expect(searchContents("alpha")).rejects.toThrow("db unavailable");
  });
});
