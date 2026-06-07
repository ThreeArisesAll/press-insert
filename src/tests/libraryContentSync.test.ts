import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import { mergeRefreshedLibrariesContents } from "../utils/libraryContentSync";
import { createContent } from "./helpers/contentFactory";

describe("libraryContentSync utils", () => {
  describe("mergeRefreshedLibrariesContents", () => {
    it("returns existing contents when refreshed is empty", () => {
      const existing = [createContent({ id: 1, library_id: 1 }), createContent({ id: 2, library_id: 2 })];
      const refreshed: Content[] = [];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      expect(result).toEqual(existing);
    });

    it("replaces contents from refreshed libraries", () => {
      const existing = [
        createContent({ id: 1, library_id: 1 }),
        createContent({ id: 2, library_id: 1 }),
        createContent({ id: 3, library_id: 2 }),
        createContent({ id: 4, library_id: 3 }),
      ];
      const refreshed = [
        createContent({ id: 10, library_id: 1 }),
        createContent({ id: 11, library_id: 1 }),
        createContent({ id: 12, library_id: 3 }),
      ];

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
      const existing = [
        createContent({ id: 1, library_id: 1 }),
        createContent({ id: 2, library_id: 2 }),
        createContent({ id: 3, library_id: 3 }),
      ];
      const refreshed = [createContent({ id: 10, library_id: 1 })];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toContain(2);
      expect(ids).toContain(3);
    });

    it("handles empty existing contents", () => {
      const existing: Content[] = [];
      const refreshed = [createContent({ id: 1, library_id: 1 }), createContent({ id: 2, library_id: 2 })];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      expect(result).toEqual(refreshed);
    });

    it("handles single library refresh", () => {
      const existing = [
        createContent({ id: 1, library_id: 1 }),
        createContent({ id: 2, library_id: 1 }),
        createContent({ id: 3, library_id: 2 }),
      ];
      const refreshed = [createContent({ id: 10, library_id: 1 })];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toEqual([3, 10]);
    });
  });
});
