import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Content, Library } from "../types";
import { useContentSearch } from "../hooks/useContentSearch";
import {
  createLibraryOrderById,
  createTestContent as createContent,
  createTestLibrary as createLibrary,
} from "./helpers/searchTestData";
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

// Hook-level coverage lives here. These tests verify that the hook picks the
// correct sort mode and forwards the right context into contentSearch utils.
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

  it("uses global recent-order mode and library-order context for global searches", () => {
    const libraries = [
      createLibrary({ id: 1, name: "Work", position: 5 }),
      createLibrary({ id: 2, name: "Assets", position: 1 }),
    ];
    const contents = [
      createContent({
        id: 1,
        library_id: 1,
        text_value: "shared keyword work",
        position: 0,
        updated_at: 10,
      }),
      createContent({
        id: 2,
        library_id: 2,
        text_value: "shared keyword assets",
        position: 3,
        updated_at: 20,
      }),
    ];
    const currentLibraryContents = contents.filter((content) => content.library_id === 1);

    const { result } = renderHook(() =>
      useContentSearch({
        contents,
        currentLibraryContents,
        libraries,
        selectedLibraryId: 1,
      })
    );

    act(() => {
      result.current.setSearchScope("global");
      result.current.setSearchQuery("shared");
    });

    expect(result.current.searchResultsSortMode).toBe("global-search-recent");
    expect(result.current.searchResults.map((content) => content.id)).toEqual([2, 1]);
    expect(vi.mocked(contentSearchUtils.filterContentsForSearch).mock.calls.at(-1)?.[3]).toEqual({
      mode: "global-search-recent",
      libraryOrderById: createLibraryOrderById([
        createLibrary({ id: 1, position: 5 }),
        createLibrary({ id: 2, position: 1 }),
      ]),
    });
  });
});
