import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchContents } from "../api";
import type { Content, Library } from "../types";
import {
  createLibraryOrderById,
  createTestContent as createContent,
  createTestLibrary as createLibrary,
} from "./helpers/searchTestData";
import * as contentSearchUtils from "../utils/contentSearch";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("tauri API searchContents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns empty array and skips backend calls for empty query", async () => {
    const result = await searchContents("   ");

    expect(result).toEqual([]);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("matches by Rapid ID when searching within one library", async () => {
    mockInvoke.mockResolvedValueOnce([
      createContent({ id: asContentId(1), rapid_id: asContentId(42), library_id: asLibraryId(10), text_value: "Alpha" }),
      createContent({ id: asContentId(2), rapid_id: asContentId(99), library_id: asLibraryId(10), text_value: "Beta" }),
    ] as Content[]);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = await searchContents("42", 10);

    expect(mockInvoke).toHaveBeenCalledWith("get_contents", { libraryId: asLibraryId(10) });
    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("passes current-library-manual sort mode to single-library search", async () => {
    const filterSpy = vi.spyOn(contentSearchUtils, "filterContentsForSearch");
    mockInvoke.mockResolvedValueOnce([
      createContent({ id: asContentId(1), rapid_id: asContentId(42), library_id: asLibraryId(10), text_value: "Alpha" }),
    ] as Content[]);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await searchContents("42", 10);

    expect(filterSpy).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ scope: "current" }),
      expect.any(Map),
      { mode: "current-library-manual" },
    );
  });

  it("keeps single-library search results in manual order even when updated_at is newer below", async () => {
    mockInvoke.mockResolvedValueOnce([
      createContent({
        id: asContentId(1),
        rapid_id: asContentId(101),
        library_id: asLibraryId(10),
        text_value: "shared keyword first",
        position: 0,
        updated_at: 10,
      }),
      createContent({
        id: asContentId(2),
        rapid_id: asContentId(102),
        library_id: asLibraryId(10),
        text_value: "shared keyword second",
        position: 1,
        updated_at: 999,
      }),
    ] as Content[]);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = await searchContents("shared", 10);

    expect(result.map((content) => content.id)).toEqual([1, 2]);
  });

  it("matches by fallback ID when rapid_id is missing", async () => {
    const legacyItem = createContent({ id: asContentId(7), library_id: asLibraryId(3), text_value: "Legacy content" });
    delete legacyItem.rapid_id;
    mockInvoke.mockResolvedValueOnce([legacyItem] as Content[]);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    const result = await searchContents("7", 3);

    expect(result.map((content) => content.id)).toEqual([7]);
  });

  it("searches across all libraries when no library ID is provided", async () => {
    mockInvoke
      .mockResolvedValueOnce([createLibrary({ id: asLibraryId(1), name: "A" }), createLibrary({ id: asLibraryId(2), name: "B" })] as Library[])
      .mockResolvedValueOnce([createContent({ id: asContentId(11), rapid_id: asContentId(11), library_id: asLibraryId(1), text_value: "Nope" })] as Content[])
      .mockResolvedValueOnce([
        createContent({ id: asContentId(21), rapid_id: asContentId(256), library_id: asLibraryId(2), text_value: "Also nope" }),
      ] as Content[]);

    const result = await searchContents("256");

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_libraries");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "get_contents", { libraryId: asLibraryId(1) });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "get_contents", { libraryId: asLibraryId(2) });
    expect(result.map((content) => content.id)).toEqual([21]);
  });

  it("matches by library name when searching globally", async () => {
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: asLibraryId(1), name: "Work" }),
        createLibrary({ id: asLibraryId(2), name: "Assets" }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({ id: asContentId(11), rapid_id: asContentId(11), library_id: asLibraryId(1), text_value: "No match text" }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({ id: asContentId(21), rapid_id: asContentId(21), library_id: asLibraryId(2), text_value: "No match text" }),
      ] as Content[]);

    const result = await searchContents("assets");

    expect(result.map((content) => content.id)).toEqual([21]);
  });

  it("passes global-search-recent sort mode plus library order to global search", async () => {
    const filterSpy = vi.spyOn(contentSearchUtils, "filterContentsForSearch");
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: asLibraryId(1), name: "Work", position: 5 }),
        createLibrary({ id: asLibraryId(2), name: "Assets", position: 2 }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({ id: asContentId(11), rapid_id: asContentId(11), library_id: asLibraryId(1), text_value: "No match text" }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({ id: asContentId(21), rapid_id: asContentId(21), library_id: asLibraryId(2), text_value: "assets" }),
      ] as Content[]);

    await searchContents("assets");

    expect(filterSpy).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ scope: "global" }),
      expect.any(Map),
      {
        libraryOrderById: createLibraryOrderById([
          createLibrary({ id: asLibraryId(1), position: 5 }),
          createLibrary({ id: asLibraryId(2), position: 2 }),
        ]),
        mode: "global-search-recent",
      },
    );
  });

  it("returns global search results in updated_at-desc order across libraries", async () => {
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: asLibraryId(1), name: "Work", position: 0 }),
        createLibrary({ id: asLibraryId(2), name: "Assets", position: 1 }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({
          id: asContentId(11),
          rapid_id: asContentId(11),
          library_id: asLibraryId(1),
          text_value: "shared keyword work",
          position: 0,
          updated_at: 10,
        }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({
          id: asContentId(21),
          rapid_id: asContentId(21),
          library_id: asLibraryId(2),
          text_value: "shared keyword assets",
          position: 0,
          updated_at: 20,
        }),
      ] as Content[]);

    const result = await searchContents("shared");

    expect(result.map((content) => content.id)).toEqual([21, 11]);
  });

  it("uses library position to break equal updated_at ties in global search results", async () => {
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: asLibraryId(1), name: "Work", position: 5 }),
        createLibrary({ id: asLibraryId(2), name: "Assets", position: 1 }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({
          id: asContentId(11),
          rapid_id: asContentId(11),
          library_id: asLibraryId(1),
          text_value: "shared keyword work",
          position: 0,
          updated_at: 100,
        }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({
          id: asContentId(21),
          rapid_id: asContentId(21),
          library_id: asLibraryId(2),
          text_value: "shared keyword assets",
          position: 5,
          updated_at: 100,
        }),
      ] as Content[]);

    const result = await searchContents("shared");

    expect(result.map((content) => content.id)).toEqual([21, 11]);
  });

  it("uses library id to break equal updated_at and equal library-position ties", async () => {
    mockInvoke
      .mockResolvedValueOnce([
        createLibrary({ id: asLibraryId(2), name: "Work", position: 0 }),
        createLibrary({ id: asLibraryId(1), name: "Assets", position: 0 }),
      ] as Library[])
      .mockResolvedValueOnce([
        createContent({
          id: asContentId(21),
          rapid_id: asContentId(21),
          library_id: asLibraryId(2),
          text_value: "shared keyword work",
          position: 0,
          updated_at: 100,
        }),
      ] as Content[])
      .mockResolvedValueOnce([
        createContent({
          id: asContentId(11),
          rapid_id: asContentId(11),
          library_id: asLibraryId(1),
          text_value: "shared keyword assets",
          position: 5,
          updated_at: 100,
        }),
      ] as Content[]);

    const result = await searchContents("shared");

    expect(result.map((content) => content.id)).toEqual([11, 21]);
  });

  it("propagates backend errors", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("db unavailable"));

    await expect(searchContents("alpha")).rejects.toThrow("db unavailable");
  });
});
