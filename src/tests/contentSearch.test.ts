import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  createLibraryNamesById,
  createLibraryOrderById,
  createTestContent as createContent,
  createTestLibrary as createLibrary,
} from "./helpers/searchTestData";
import {
  collectAvailableTags,
  filterContentsForSearch,
  getSearchResultsSortMode,
  hasActiveContentSearch,
  sortContentsForSearchResults,
} from "../utils/contentSearch";

// Comparator-level coverage lives here. These tests define the raw ordering
// contract before hooks, components, or App wiring add their own behavior.
describe("contentSearch utils", () => {
  const contents = [
    createContent({
      id: asContentId(1),
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Invoice template",
      tags: ["work", "invoice"],
      updated_at: 5,
    }),
    createContent({
      id: asContentId(2),
      library_id: asLibraryId(2),
      content_type: "file",
      text_value: null,
      note_text: "Brand logo",
      file_path: "/tmp/logo.png",
      tags: ["brand"],
      updated_at: 10,
    }),
  ];

  const libraries = [
    createLibrary({ id: asLibraryId(1), name: "Work" }),
    createLibrary({ id: asLibraryId(2), name: "Assets" }),
  ];
  const libraryNamesById = createLibraryNamesById(libraries);

  it("detects active search criteria", () => {
    expect(
      hasActiveContentSearch({
        query: "",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: asLibraryId(1),
      }),
    ).toBe(false);

    expect(
      hasActiveContentSearch({
        query: "invoice",
        scope: "global",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: asLibraryId(1),
      }),
    ).toBe(true);
  });

  it("ignores whitespace-only selected tags when checking active search", () => {
    expect(
      hasActiveContentSearch({
        query: "",
        scope: "global",
        contentTypes: [],
        selectedTags: ["   ", "#"],
        selectedLibraryId: asLibraryId(1),
      }),
    ).toBe(false);
  });

  it("collects unique tags", () => {
    expect(collectAvailableTags(contents)).toEqual(["brand", "invoice", "work"]);
  });

  it("filters by current library scope and type", () => {
    const result = filterContentsForSearch(
      contents,
      { query: "", scope: "current", contentTypes: ["text"], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("uses manual list order for current-scope search results even when updated_at differs", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(19),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword first",
          position: 0,
          updated_at: 10,
        }),
        createContent({
          id: asContentId(20),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword second",
          position: 1,
          updated_at: 20,
        }),
      ],
      { query: "shared", scope: "current", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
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
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("does not match by library name when scope is current", () => {
    const result = filterContentsForSearch(
      contents,
      { query: "assets", scope: "current", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(2) },
      libraryNamesById,
    );

    expect(result).toEqual([]);
  });

  it("matches by library name when scope is global", () => {
    const result = filterContentsForSearch(
      contents,
      { query: "assets", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([2]);
  });

  it("matches query by explicit Rapid ID", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(3),
          rapid_id: asContentId(42),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Unrelated text",
          tags: [],
          updated_at: 11,
        }),
        createContent({
          id: asContentId(4),
          rapid_id: asContentId(108),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Also unrelated",
          tags: [],
          updated_at: 12,
        }),
      ],
      { query: "42", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([3]);
  });

  it("matches query by fallback ID when Rapid ID is missing", () => {
    const legacyContent = createContent({
      id: asContentId(5),
      library_id: asLibraryId(1),
      content_type: "text",
      text_value: "Legacy item",
      tags: [],
      updated_at: 13,
    });
    delete legacyContent.rapid_id;

    const result = filterContentsForSearch(
      [legacyContent],
      { query: "5", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([5]);
  });

  it("does not match by Rapid ID when Rapid ID matching is disabled", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(6),
          rapid_id: asContentId(33),
          library_id: asLibraryId(1),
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
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result).toEqual([]);
  });

  it("does not match by Rapid Alias when Rapid Alias matching is disabled", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(7),
          rapid_id: asContentId(99),
          rapid_alias: "greeting",
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "No alias in text",
          tags: [],
          updated_at: 14,
        }),
      ],
      {
        query: "greeting",
        scope: "global",
        contentTypes: [],
        matchRapidAlias: false,
        selectedTags: [],
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result).toEqual([]);
  });

  it("matches by Rapid Alias when only Rapid ID matching is disabled", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(8),
          rapid_id: asContentId(99),
          rapid_alias: "greeting",
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "No alias in text",
          tags: [],
          updated_at: 14,
        }),
      ],
      {
        query: "greeting",
        scope: "global",
        contentTypes: [],
        matchRapidId: false,
        selectedTags: [],
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([8]);
  });

  it("normalizes stored tags when filtering by selected tags", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(3),
          library_id: asLibraryId(1),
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
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([3]);
  });

  it("supports filtering by multiple content types", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "",
        scope: "global",
        contentTypes: ["text", "file"],
        selectedTags: [],
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([2, 1]);
  });

  it("sorts starred matches before non-starred matches", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(7),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          is_starred: false,
          updated_at: 100,
        }),
        createContent({
          id: asContentId(8),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 1,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([8, 7]);
  });

  it("uses position to break equal updated_at ties within the same star group", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(9),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 1,
        }),
        createContent({
          id: asContentId(10),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 0,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([10, 9]);
  });

  it("uses ascending id as the final search ordering tie-breaker", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(12),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 0,
        }),
        createContent({
          id: asContentId(11),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          is_starred: true,
          updated_at: 100,
          position: 0,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([11, 12]);
  });

  it("uses library order before content position for global equal-updated ties", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(13),
          library_id: asLibraryId(2),
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 0,
        }),
        createContent({
          id: asContentId(14),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 5,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
      {
        libraryOrderById: createLibraryOrderById([
          createLibrary({ id: asLibraryId(1), position: 0 }),
          createLibrary({ id: asLibraryId(2), position: 1 }),
        ]),
      },
    );

    expect(result.map((content) => content.id)).toEqual([14, 13]);
  });

  it("uses library id before cross-library content position when library order ties", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(17),
          library_id: asLibraryId(2),
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 0,
        }),
        createContent({
          id: asContentId(18),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 100,
          position: 5,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
      {
        libraryOrderById: createLibraryOrderById([
          createLibrary({ id: asLibraryId(1), position: 0 }),
          createLibrary({ id: asLibraryId(2), position: 0 }),
        ]),
      },
    );

    expect(result.map((content) => content.id)).toEqual([18, 17]);
  });

  it("exposes explicit sort mode mapping for current and global scopes", () => {
    expect(getSearchResultsSortMode("current")).toBe("current-library-manual");
    expect(getSearchResultsSortMode("global")).toBe("global-search-recent");
  });

  it("lets explicit global-search-recent mode override current-scope default ordering", () => {
    const result = [
      createContent({
        id: asContentId(21),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "shared keyword first",
        position: 0,
        updated_at: 10,
      }),
      createContent({
        id: asContentId(22),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "shared keyword second",
        position: 1,
        updated_at: 20,
      }),
    ].sort((a, b) => sortContentsForSearchResults(a, b, { mode: "global-search-recent" }));

    expect(result.map((content) => content.id)).toEqual([22, 21]);
  });

  it("lets explicit current-library-manual mode ignore library ordering and updated_at", () => {
    const result = [
      createContent({
        id: asContentId(23),
        library_id: asLibraryId(2),
        content_type: "text",
        text_value: "shared keyword later",
        position: 1,
        updated_at: 200,
      }),
      createContent({
        id: asContentId(24),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "shared keyword earlier",
        position: 0,
        updated_at: 100,
      }),
    ].sort((a, b) =>
      sortContentsForSearchResults(a, b, {
        mode: "current-library-manual",
        libraryOrderById: createLibraryOrderById([
          createLibrary({ id: asLibraryId(1), position: 99 }),
          createLibrary({ id: asLibraryId(2), position: 0 }),
        ]),
      }),
    );

    expect(result.map((content) => content.id)).toEqual([24, 23]);
  });

  it("normalizes millisecond updated_at values before search ordering", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(15),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 1_700_000_000_000,
          position: 1,
        }),
        createContent({
          id: asContentId(16),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword",
          updated_at: 1_700_000_000,
          position: 0,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([16, 15]);
  });

  it("applies library order after normalizing mixed second and millisecond timestamps", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(25),
          library_id: asLibraryId(2),
          content_type: "text",
          text_value: "shared keyword library two",
          updated_at: 1_700_000_000_000,
          position: 9,
        }),
        createContent({
          id: asContentId(26),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword library one",
          updated_at: 1_700_000_000,
          position: 1,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
      {
        libraryOrderById: createLibraryOrderById([
          createLibrary({ id: asLibraryId(1), position: 0 }),
          createLibrary({ id: asLibraryId(2), position: 1 }),
        ]),
      },
    );

    expect(result.map((content) => content.id)).toEqual([26, 25]);
  });

  it("falls through from normalized updated_at and library order ties to library id, then position", () => {
    const result = filterContentsForSearch(
      [
        createContent({
          id: asContentId(28),
          library_id: asLibraryId(2),
          content_type: "text",
          text_value: "shared keyword second library",
          updated_at: 1_700_000_000_000,
          position: 0,
        }),
        createContent({
          id: asContentId(27),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword first library",
          updated_at: 1_700_000_000,
          position: 7,
        }),
        createContent({
          id: asContentId(29),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "shared keyword first library later position",
          updated_at: 1_700_000_000,
          position: 9,
        }),
      ],
      { query: "shared", scope: "global", contentTypes: [], selectedTags: [], selectedLibraryId: asLibraryId(1) },
      libraryNamesById,
      {
        libraryOrderById: createLibraryOrderById([
          createLibrary({ id: asLibraryId(1), position: 0 }),
          createLibrary({ id: asLibraryId(2), position: 0 }),
        ]),
      },
    );

    expect(result.map((content) => content.id)).toEqual([27, 29, 28]);
  });

  it("ignores duplicated and invalid content types in filters", () => {
    const result = filterContentsForSearch(
      contents,
      {
        query: "",
        scope: "global",
        contentTypes: ["text", "text", "unknown" as Content["content_type"]],
        selectedTags: [],
        selectedLibraryId: asLibraryId(1),
      },
      libraryNamesById,
    );

    expect(result.map((content) => content.id)).toEqual([1]);
  });

  it("treats missing contentTypes as no type filter (legacy-safe)", () => {
    const filters = {
      query: "",
      scope: "global",
      selectedTags: [],
      selectedLibraryId: asLibraryId(1),
    } as unknown as Parameters<typeof hasActiveContentSearch>[0];

    expect(hasActiveContentSearch(filters)).toBe(false);
  });

  describe("tag filtering", () => {
    const tagTestContents = [
      createContent({
        id: asContentId(101),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Content with single tag",
        tags: ["work"],
        updated_at: 10,
      }),
      createContent({
        id: asContentId(102),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Content with multiple tags",
        tags: ["work", "urgent", "invoice"],
        updated_at: 9,
      }),
      createContent({
        id: asContentId(103),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Content with different tags",
        tags: ["personal", "notes"],
        updated_at: 8,
      }),
      createContent({
        id: asContentId(104),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Content with no tags",
        tags: [],
        updated_at: 7,
      }),
      createContent({
        id: asContentId(105),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Content with whitespace-only tags",
        tags: ["  ", "#", ""],
        updated_at: 6,
      }),
      createContent({
        id: asContentId(106),
        library_id: asLibraryId(1),
        content_type: "text",
        text_value: "Content with mixed case tags",
        tags: ["Work", "URGENT", "Invoice"],
        updated_at: 5,
      }),
    ];

    it("filters by single tag without query", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["work"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("excludes content without matching tags when filtering by tag", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["urgent"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([102, 106]);
      expect(result.map((content) => content.id)).not.toContain(104);
    });

    it("matches content with any selected tag (OR logic)", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        {
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["work", "urgent"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      // OR: work matches 101,102,106; urgent matches 102,106 → union = 101,102,106
      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("returns content matching any selected tag even when some tags don't exist", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        {
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["work", "nonexistent"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      // OR: work matches; nonexistent matches nothing → union = work matches
      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("returns empty when selected tag does not match any content", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        {
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["nonexistent"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      expect(result).toEqual([]);
    });

    it("does not match content with no tags when filtering by tag", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["work"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).not.toContain(104);
    });

    it("normalizes tag input (strips # prefix and whitespace)", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["#work"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("normalizes tag input (case insensitive)", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["WORK"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("ignores whitespace-only tags in selectedTags", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        {
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["   ", "work"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("ignores hash-only tags in selectedTags", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        {
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["#", "work"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([101, 102, 106]);
    });

    it("hasActiveContentSearch returns true for single selected tag", () => {
      expect(
        hasActiveContentSearch({
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["work"],
          selectedLibraryId: asLibraryId(1),
        }),
      ).toBe(true);
    });

    it("hasActiveContentSearch returns true for multiple selected tags", () => {
      expect(
        hasActiveContentSearch({
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["work", "urgent"],
          selectedLibraryId: asLibraryId(1),
        }),
      ).toBe(true);
    });

    it("hasActiveContentSearch ignores whitespace-only selected tags", () => {
      expect(
        hasActiveContentSearch({
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["   ", "  ", ""],
          selectedLibraryId: asLibraryId(1),
        }),
      ).toBe(false);
    });

    it("hasActiveContentSearch ignores hash-only selected tags", () => {
      expect(
        hasActiveContentSearch({
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["#", "##", "###"],
          selectedLibraryId: asLibraryId(1),
        }),
      ).toBe(false);
    });

    it("hasActiveContentSearch returns true when query is empty but tags are selected", () => {
      expect(
        hasActiveContentSearch({
          query: "",
          scope: "global",
          contentTypes: [],
          selectedTags: ["work"],
          selectedLibraryId: asLibraryId(1),
        }),
      ).toBe(true);
    });

    it("combines tag filter with query filter", () => {
      const result = filterContentsForSearch(
        tagTestContents,
        {
          query: "multiple",
          scope: "global",
          contentTypes: [],
          selectedTags: ["work"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([102]);
    });

    it("combines tag filter with content type filter", () => {
      const contentsWithType = [
        createContent({
          id: asContentId(201),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Text content with work tag",
          tags: ["work"],
          updated_at: 10,
        }),
        createContent({
          id: asContentId(202),
          library_id: asLibraryId(1),
          content_type: "file",
          text_value: null,
          file_path: "/img.png",
          tags: ["work"],
          updated_at: 9,
        }),
      ];

      const result = filterContentsForSearch(
        contentsWithType,
        {
          query: "",
          scope: "global",
          contentTypes: ["text"],
          selectedTags: ["work"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([201]);
    });

    it("returns matching content when content type filter matches tag filter", () => {
      const contentsWithType = [
        createContent({
          id: asContentId(301),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Text content with work tag",
          tags: ["work"],
          updated_at: 10,
        }),
        createContent({
          id: asContentId(302),
          library_id: asLibraryId(1),
          content_type: "file",
          text_value: null,
          file_path: "/audio.mp3",
          tags: ["work"],
          updated_at: 9,
        }),
      ];

      const result = filterContentsForSearch(
        contentsWithType,
        {
          query: "",
          scope: "global",
          contentTypes: ["file"],
          selectedTags: ["work"],
          selectedLibraryId: asLibraryId(1),
        },
        libraryNamesById,
      );

      // File content with matching tag should be returned
      expect(result).toEqual([expect.objectContaining({ id: asContentId(302) })]);
    });

    it("filters tags across multiple libraries with global scope", () => {
      const multiLibraryContents = [
        createContent({
          id: asContentId(401),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Library 1 content",
          tags: ["work"],
          updated_at: 10,
        }),
        createContent({
          id: asContentId(402),
          library_id: asLibraryId(2),
          content_type: "text",
          text_value: "Library 2 content",
          tags: ["work"],
          updated_at: 9,
        }),
        createContent({
          id: asContentId(403),
          library_id: asLibraryId(3),
          content_type: "text",
          text_value: "Library 3 content",
          tags: ["personal"],
          updated_at: 8,
        }),
      ];

      const result = filterContentsForSearch(
        multiLibraryContents,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["work"], selectedLibraryId: null },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([401, 402]);
    });

    it("filters tags within current library scope", () => {
      const multiLibraryContents = [
        createContent({
          id: asContentId(501),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Library 1 content",
          tags: ["work"],
          updated_at: 10,
        }),
        createContent({
          id: asContentId(502),
          library_id: asLibraryId(2),
          content_type: "text",
          text_value: "Library 2 content",
          tags: ["work"],
          updated_at: 9,
        }),
      ];

      const result = filterContentsForSearch(
        multiLibraryContents,
        { query: "", scope: "current", contentTypes: [], selectedTags: ["work"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([501]);
    });

    it("handles content with empty tags array correctly", () => {
      const contentsWithEmptyTags = [
        createContent({
          id: asContentId(601),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Has no tags",
          tags: [],
          updated_at: 10,
        }),
        createContent({
          id: asContentId(602),
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Has work tag",
          tags: ["work"],
          updated_at: 9,
        }),
      ];

      const result = filterContentsForSearch(
        contentsWithEmptyTags,
        { query: "", scope: "global", contentTypes: [], selectedTags: ["work"], selectedLibraryId: asLibraryId(1) },
        libraryNamesById,
      );

      expect(result.map((content) => content.id)).toEqual([602]);
    });
  });
});
