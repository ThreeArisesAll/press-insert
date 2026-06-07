import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  buildContentRapidIdIndex,
  findContentByRapidId,
  findContentByRapidIdIndexed,
  getContentRapidId,
} from "../utils/contentRapidId";
import { createContent } from "./helpers/contentFactory";

describe("contentRapidId utils", () => {
  describe("getContentRapidId", () => {
    it("returns rapid_id when present", () => {
      const content = createContent({ id: asContentId(1), rapid_id: asContentId(42) });
      expect(getContentRapidId(content)).toBe(42);
    });

    it("falls back to id when rapid_id is missing", () => {
      const content = createContent({ id: asContentId(1) });
      delete content.rapid_id;
      expect(getContentRapidId(content)).toBe(1);
    });

    it("falls back to id when rapid_id is undefined", () => {
      const content = createContent({ id: asContentId(5) });
      content.rapid_id = undefined;
      expect(getContentRapidId(content)).toBe(5);
    });

    it("falls back to id when rapid_id is null", () => {
      const content = createContent({ id: asContentId(5) });
      content.rapid_id = null as unknown as number;
      expect(getContentRapidId(content)).toBe(5);
    });

    it("returns rapid_id of 1 (minimum valid)", () => {
      const content = createContent({ id: asContentId(100), rapid_id: asContentId(1) });
      expect(getContentRapidId(content)).toBe(1);
    });

    it("returns rapid_id at MAX_RAPID_ID boundary (9999999999999999)", () => {
      const content = createContent({ id: asContentId(1), rapid_id: asContentId(9999999999999999) });
      expect(getContentRapidId(content)).toBe(9999999999999999);
    });

    it("returns rapid_id of 0 (nullish coalescing does not treat 0 as nullish)", () => {
      const content = createContent({ id: asContentId(5), rapid_id: asContentId(0) });
      expect(getContentRapidId(content)).toBe(0);
    });
  });

  describe("buildContentRapidIdIndex", () => {
    it("builds index by rapid_id", () => {
      const contents = [
        createContent({ id: asContentId(1), rapid_id: asContentId(10) }),
        createContent({ id: asContentId(2), rapid_id: asContentId(20) }),
        createContent({ id: asContentId(3), rapid_id: asContentId(30) }),
      ];
      const index = buildContentRapidIdIndex(contents);

      expect(index.get(10)?.id).toBe(1);
      expect(index.get(20)?.id).toBe(2);
      expect(index.get(30)?.id).toBe(3);
    });

    it("uses id as fallback when rapid_id is missing", () => {
      const content1 = createContent({ id: asContentId(1), rapid_id: asContentId(10) });
      const content2 = createContent({ id: asContentId(2) });
      delete content2.rapid_id;
      const contents = [content1, content2];
      const index = buildContentRapidIdIndex(contents);

      expect(index.get(10)?.id).toBe(1);
      expect(index.get(2)?.id).toBe(2);
    });

    it("handles empty contents array", () => {
      const index = buildContentRapidIdIndex([]);
      expect(index.size).toBe(0);
    });
  });

  describe("findContentByRapidId", () => {
    it("finds content by rapid_id", () => {
      const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(10) }), createContent({ id: asContentId(2), rapid_id: asContentId(20) })];
      expect(findContentByRapidId(contents, 10)?.id).toBe(1);
    });

    it("finds content by fallback id", () => {
      const content = createContent({ id: asContentId(3) });
      delete content.rapid_id;
      const contents = [content];
      expect(findContentByRapidId(contents, 3)?.id).toBe(3);
    });

    it("returns null when not found", () => {
      const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(10) })];
      expect(findContentByRapidId(contents, 99)).toBe(null);
    });

    it("handles empty contents array", () => {
      expect(findContentByRapidId([], 10)).toBe(null);
    });
  });

  describe("findContentByRapidIdIndexed", () => {
    it("finds content from index first", () => {
      const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(10) }), createContent({ id: asContentId(2), rapid_id: asContentId(20) })];
      const index = buildContentRapidIdIndex(contents);

      expect(findContentByRapidIdIndexed(index, contents, 10)?.id).toBe(1);
    });

    it("falls back to linear search when not in index", () => {
      const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(10) }), createContent({ id: asContentId(2), rapid_id: asContentId(20) })];
      const index = buildContentRapidIdIndex([contents[0]]);

      expect(findContentByRapidIdIndexed(index, contents, 20)?.id).toBe(2);
    });

    it("returns null when not found anywhere", () => {
      const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(10) })];
      const index = buildContentRapidIdIndex(contents);

      expect(findContentByRapidIdIndexed(index, contents, 99)).toBe(null);
    });
  });
});
