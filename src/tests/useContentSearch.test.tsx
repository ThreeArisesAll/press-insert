import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Content, Library } from "../types";
import { useContentSearch } from "../hooks/useContentSearch";
import * as contentSearchUtils from "../utils/contentSearch";

vi.mock("../utils/contentSearch", async () => {
  const actual = await vi.importActual<typeof import("../utils/contentSearch")>(
    "../utils/contentSearch"
  );

  return {
    ...actual,
    collectAvailableTags: vi.fn((contents: Content[]) => actual.collectAvailableTags(contents)),
    filterContentsForSearch: vi.fn((contents, filters, libraryNamesById, sortContext) => {
      return actual.filterContentsForSearch(contents, filters, libraryNamesById, sortContext);
    }),
    hasActiveContentSearch: vi.fn((filters) => actual.hasActiveContentSearch(filters)),
  };
});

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

function createContent(overrides: Partial<Content>): Content {
  return {
    id: overrides.id ?? 1,
    rapid_id: overrides.rapid_id ?? overrides.id ?? 1,
    library_id: overrides.library_id ?? 1,
    content_type: overrides.content_type ?? "text",
    text_value: overrides.text_value ?? "example",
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

describe("useContentSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("collects available tags from the current library slice when scope is current", () => {
    const libraries = [
      createLibrary({ id: 1, name: "Work" }),
      createLibrary({ id: 2, name: "Assets" }),
    ];
    const currentLibraryContents = [
      createContent({ id: 1, library_id: 1, tags: ["work", "invoice"] }),
    ];
    const contents = [
      ...currentLibraryContents,
      createContent({ id: 2, library_id: 2, tags: ["brand"] }),
    ];

    const { result } = renderHook(() =>
      useContentSearch({
        contents,
        currentLibraryContents,
        libraries,
        selectedLibraryId: 1,
      })
    );

    act(() => {
      result.current.setSearchScope("current");
    });

    expect(result.current.availableSearchTags).toEqual(["invoice", "work"]);
    expect(vi.mocked(contentSearchUtils.collectAvailableTags).mock.calls.at(-1)?.[0]).toEqual(
      currentLibraryContents
    );
  });

  it("filters current-scope searches against the current library slice instead of all contents", () => {
    const libraries = [
      createLibrary({ id: 1, name: "Work" }),
      createLibrary({ id: 2, name: "Assets" }),
    ];
    const currentLibraryContents = [
      createContent({
        id: 1,
        library_id: 1,
        text_value: "Invoice template",
        tags: ["work"],
        updated_at: 10,
      }),
    ];
    const contents = [
      ...currentLibraryContents,
      createContent({
        id: 2,
        library_id: 2,
        text_value: "Brand logo",
        tags: ["brand"],
        updated_at: 20,
      }),
    ];

    const { result } = renderHook(() =>
      useContentSearch({
        contents,
        currentLibraryContents,
        libraries,
        selectedLibraryId: 1,
      })
    );

    act(() => {
      result.current.setSearchScope("current");
      result.current.setSearchQuery("invoice");
    });

    expect(result.current.searchResults.map((content) => content.id)).toEqual([1]);
    expect(vi.mocked(contentSearchUtils.filterContentsForSearch).mock.calls.at(-1)?.[0]).toEqual(
      currentLibraryContents
    );
  });

  it("keeps current-scope search results in manual list order instead of updated_at order", () => {
    const libraries = [createLibrary({ id: 1, name: "Work", position: 0 })];
    const currentLibraryContents = [
      createContent({
        id: 1,
        library_id: 1,
        text_value: "invoice first",
        position: 0,
        updated_at: 10,
      }),
      createContent({
        id: 2,
        library_id: 1,
        text_value: "invoice second",
        position: 1,
        updated_at: 20,
      }),
    ];

    const { result } = renderHook(() =>
      useContentSearch({
        contents: currentLibraryContents,
        currentLibraryContents,
        libraries,
        selectedLibraryId: 1,
      })
    );

    act(() => {
      result.current.setSearchScope("current");
      result.current.setSearchQuery("invoice");
    });

    expect(result.current.searchResultsSortMode).toBe("current-library-manual");
    expect(result.current.searchResults.map((content) => content.id)).toEqual([1, 2]);
    expect(vi.mocked(contentSearchUtils.filterContentsForSearch).mock.calls.at(-1)?.[3]).toEqual({
      mode: "current-library-manual",
    });
  });
});
