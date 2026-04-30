import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  collectAvailableTags,
  filterContentsForSearch,
  hasActiveContentSearch,
} from "../utils/contentSearch";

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

describe("contentSearch utils", () => {
  const contents: Content[] = [
    createContent({
      id: 1,
      library_id: 1,
      content_type: "text",
      text_value: "Invoice template",
      tags: ["work", "invoice"],
      updated_at: 5,
    }),
    createContent({
      id: 2,
      library_id: 2,
      content_type: "image",
      text_value: null,
      note_text: "Brand logo",
      image_path: "/tmp/logo.png",
      tags: ["brand"],
      updated_at: 10,
    }),
  ];

  const libraryNamesById = new Map<number, string>([
    [1, "Work"],
    [2, "Assets"],
  ]);

  it("detects active search criteria", () => {
    expect(
      hasActiveContentSearch({
        query: "",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      })
    ).toBe(false);

    expect(
      hasActiveContentSearch({
        query: "invoice",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      })
    ).toBe(true);
  });

  it("ignores whitespace-only selected tags when checking active search", () => {
    expect(
      hasActiveContentSearch({
        query: "",
        scope: "global",
        contentTypes: [],
        selectedTags: ["   ", "#"],
        selectedLibraryId: 1,
      })
    ).toBe(false);
  });

  it("collects unique tags", () => {
    expect(collectAvailableTags(contents)).toEqual(["brand", "invoice", "work"]);
  });

  it("filters by current library scope and type", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "",
        scope: "current",
        contentTypes: ["text"],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("uses manual list order for current-scope search results even when updated_at differs", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 19,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword first",
          position: 0,
          updated_at: 10,
        }),
        createContent({
          id: 20,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword second",
          position: 1,
          updated_at: 20,
        }),
      ],
      {
        query: "shared",
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([19, 20]);
  });

  it("filters by query and tags", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "invoice",
        scope: "global",
        contentTypes: [],
        selectedTags: ["work"],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("does not match by library name when scope is current", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "assets",
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 2,
      },
      libraryNamesById
    );

    expect(result).toEqual([]);
  });

  it("matches by library name when scope is global", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "assets",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([2]);
  });

  it("matches query by explicit Rapid ID", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 3,
          rapid_id: 42,
          library_id: 1,
          content_type: "text",
          text_value: "Unrelated text",
          tags: [],
          updated_at: 11,
        }),
        createContent({
          id: 4,
          rapid_id: 108,
          library_id: 1,
          content_type: "text",
          text_value: "Also unrelated",
          tags: [],
          updated_at: 12,
        }),
      ],
      {
        query: "42",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([3]);
  });

  it("matches query by fallback ID when Rapid ID is missing", () => {
    const legacyContent = createContent({
      id: 5,
      library_id: 1,
      content_type: "text",
      text_value: "Legacy item",
      tags: [],
      updated_at: 13,
    });
    delete legacyContent.rapid_id;

    const result = filterContentsForSearch(
      [legacyContent],
      {
        query: "5",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([5]);
  });

  it("does not match by Rapid ID when Rapid ID matching is disabled", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 6,
          rapid_id: 33,
          library_id: 1,
          content_type: "text",
          text_value: "No number in text",
          tags: [],
          updated_at: 14,
        }),
      ],
      {
        query: "33",
        scope: "global",
        contentTypes: [],
        matchRapidId: false,
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result).toEqual([]);
  });

  it("normalizes stored tags when filtering by selected tags", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 3,
          library_id: 1,
          content_type: "text",
          text_value: "Legacy tag row",
          tags: [" Work ", "#Urgent"],
          updated_at: 11,
        }),
      ],
      {
        query: "",
        scope: "global",
        contentTypes: [],
        selectedTags: ["work", "urgent"],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([3]);
  });

  it("supports filtering by multiple content types", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "",
        scope: "global",
        contentTypes: ["text", "image"],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([2, 1]);
  });

  it("sorts starred matches before non-starred matches", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 7,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          is_starred: false,
          updated_at: 100,
        }),
        createContent({
          id: 8,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 1,
        }),
      ],
      {
        query: "shared",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([8, 7]);
  });

  it("uses position to break equal updated_at ties within the same star group", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 9,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 1,
        }),
        createContent({
          id: 10,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 0,
        }),
      ],
      {
        query: "shared",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([10, 9]);
  });

  it("uses ascending id as the final search ordering tie-breaker", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 12,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 0,
        }),
        createContent({
          id: 11,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 0,
        }),
      ],
      {
        query: "shared",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([11, 12]);
  });

  it("uses library order before content position for global equal-updated ties", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 13,
          library_id: 2,
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 0,
        }),
        createContent({
          id: 14,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 5,
        }),
      ],
      {
        query: "shared",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById,
      {
        libraryOrderById: new Map([
          [1, 0],
          [2, 1],
        ]),
      }
    );

    expect(result.map((content) => content.id)).toEqual([14, 13]);
  });

  it("uses library id before cross-library content position when library order ties", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 17,
          library_id: 2,
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 0,
        }),
        createContent({
          id: 18,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 5,
        }),
      ],
      {
        query: "shared",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById,
      {
        libraryOrderById: new Map([
          [1, 0],
          [2, 0],
        ]),
      }
    );

    expect(result.map((content) => content.id)).toEqual([18, 17]);
  });

  it("normalizes millisecond updated_at values before search ordering", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: 15,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 1_700_000_000_000,
          position: 1,
        }),
        createContent({
          id: 16,
          library_id: 1,
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 1_700_000_000,
          position: 0,
        }),
      ],
      {
        query: "shared",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([16, 15]);
  });

  it("ignores duplicated and invalid content types in filters", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "",
        scope: "global",
        contentTypes: ["text", "text", "unknown" as Content["content_type"]],
        selectedTags: [],
        selectedLibraryId: 1,
      },
      libraryNamesById
    );

    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("treats missing contentTypes as no type filter (legacy-safe)", () => {
    const filters = {
      query: "",
      scope: "global",
      selectedTags: [],
      selectedLibraryId: 1,
    } as unknown as Parameters<typeof hasActiveContentSearch>[0];

    expect(hasActiveContentSearch(filters)).toBe(false);
  });
});
