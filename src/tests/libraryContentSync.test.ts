import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";

const createContent = (id: number, libraryId: number): Content => ({
  id,
  library_id: libraryId,
  content_type: "text",
  text_value: `content-${id}`,
  image_path: null,
  is_starred: false,
  position: 0,
  created_at: Date.now(),
  updated_at: Date.now(),
});

describe("libraryContentSync utils", () => {
  describe("mergeRefreshedLibrariesContents", () => {
    it("returns existing contents when refreshed is empty", () => {
      const existing = [createContent(1, 1), createContent(2, 2)];
      const refreshed: Content[] = [];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      expect(result).toEqual(existing);
    });

    it("replaces contents from refreshed libraries", () => {
      const existing = [
        createContent(1, 1),
        createContent(2, 1),
        createContent(3, 2),
        createContent(4, 3),
      ];
      const refreshed = [createContent(10, 1), createContent(11, 1), createContent(12, 3)];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toContain(3);
      expect(ids).not.toContain(1);
      expect(ids).not.toContain(2);
      expect(ids).not.toContain(4);
      expect(ids).toContain(10);
      expect(ids).toContain(11);
      expect(ids).toContain(12);
    });

    it("preserves contents from non-refreshed libraries", () => {
      const existing = [createContent(1, 1), createContent(2, 2), createContent(3, 3)];
      const refreshed = [createContent(10, 1)];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toContain(2);
      expect(ids).toContain(3);
    });

    it("handles empty existing contents", () => {
      const existing: Content[] = [];
      const refreshed = [createContent(1, 1), createContent(2, 2)];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      expect(result).toEqual(refreshed);
    });

    it("handles single library refresh", () => {
      const existing = [createContent(1, 1), createContent(2, 1), createContent(3, 2)];
      const refreshed = [createContent(10, 1)];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toEqual([3, 10]);
    });
  });
});
