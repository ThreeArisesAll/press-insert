import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import type { Content } from "../types";
import {
  buildContentRapidIdIndex,
  buildContentTokenIndex,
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

  describe("buildContentTokenIndex", () => {
    it("indexes by rapid_id as string key", () => {
      const contents = [
        createContent({ id: asContentId(10), rapid_id: asContentId(1), text_value: "Alpha" }),
        createContent({ id: asContentId(20), rapid_id: asContentId(2), text_value: "Beta" }),
      ];
      const index = buildContentTokenIndex(contents);

      expect(index.get("1")?.text_value).toBe("Alpha");
      expect(index.get("2")?.text_value).toBe("Beta");
      expect(index.size).toBe(2);
    });

    it("indexes alias lowercased alongside the numeric key", () => {
      const content = createContent({ id: asContentId(1), rapid_id: asContentId(1), text_value: "X" });
      content.rapid_alias = "Foo";
      const index = buildContentTokenIndex([content]);

      expect(index.get("1")?.text_value).toBe("X");
      expect(index.get("foo")?.text_value).toBe("X");
      expect(index.get("Foo")).toBeUndefined();
    });

    it("handles empty contents array", () => {
      expect(buildContentTokenIndex([]).size).toBe(0);
    });
  });

  describe("findContentByRapidIdIndexed", () => {
    it("finds content from index first", () => {
      const contents = [
        createContent({ id: asContentId(1), rapid_id: asContentId(10) }),
        createContent({ id: asContentId(2), rapid_id: asContentId(20) }),
      ];
      const index = buildContentRapidIdIndex(contents);

      expect(findContentByRapidIdIndexed(index, 10)?.id).toBe(1);
    });

    it("returns null when not found in index", () => {
      const contents = [createContent({ id: asContentId(1), rapid_id: asContentId(10) })];
      const index = buildContentRapidIdIndex(contents);

      expect(findContentByRapidIdIndexed(index, 99)).toBe(null);
    });
  });
});
