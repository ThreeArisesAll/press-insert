import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContentsBulk, createContent, editContent, setContentTags, updateContentsPositions } from "../api";
import { createTestContent } from "./helpers/searchTestData";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("tauri API content edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getContentsBulk", () => {
    it("returns empty array for empty library IDs without backend call", async () => {
      const result = await getContentsBulk([]);

      expect(result).toEqual([]);
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("fetches contents for multiple libraries in a single backend round trip", async () => {
      const contents = [
        createTestContent({ id: asContentId(1), library_id: asLibraryId(10) }),
        createTestContent({ id: asContentId(2), library_id: asLibraryId(20) }),
      ];
      mockInvoke.mockResolvedValueOnce(contents);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await getContentsBulk([10, 20]);

      expect(mockInvoke).toHaveBeenCalledWith("get_contents_bulk", { input: { library_ids: [10, 20] } });
      expect(result).toEqual(contents);
    });

    it("throws when backend call fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Bulk fetch failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContentsBulk([1, 2, 3])).rejects.toThrow("Bulk fetch failed");
    });
  });

  describe("createContent - all content types", () => {
    it("creates text content passing only relevant fields", async () => {
      const content = createTestContent({ id: asContentId(1), content_type: "text", text_value: "Hello" });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "text", "Hello", null);

      expect(mockInvoke).toHaveBeenCalledWith("create_content", {
        input: {
          library_id: asLibraryId(1),
          content_type: "text",
          text_value: "Hello",
          file_path: null,
          note_text: null,
          url_value: null,
          thumbnail_path: null,
          rapid_alias: null,
        },
      });
      expect(result.content_type).toBe("text");
      expect(result.text_value).toBe("Hello");
    });

    it("creates image content with note text", async () => {
      const content = createTestContent({
        id: asContentId(2),
        content_type: "file",
        file_path: "/img.png",
        note_text: "Screenshot",
      });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "file", null, "/img.png", "Screenshot");

      expect(result.content_type).toBe("file");
      expect(result.file_path).toBe("/img.png");
      expect(result.note_text).toBe("Screenshot");
    });

    it("creates video content with video path", async () => {
      const content = createTestContent({ id: asContentId(3), content_type: "file", file_path: "/vid.mp4" });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "file", null, null, null, "/vid.mp4");

      expect(result.content_type).toBe("file");
    });

    it("creates audio content with audio path", async () => {
      mockInvoke.mockResolvedValueOnce(
        createTestContent({ id: asContentId(4), content_type: "file", file_path: "/aud.mp3" }),
      );

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "file", null, null, null, null, "/aud.mp3");

      expect(result.content_type).toBe("file");
    });

    it("creates content without optional note text (default null)", async () => {
      mockInvoke.mockResolvedValueOnce(createTestContent({ id: asContentId(5) }));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await createContent(1, "text", "No note", null);

      expect(mockInvoke).toHaveBeenCalledWith(
        "create_content",
        expect.objectContaining({ input: expect.objectContaining({ note_text: null }) }),
      );
    });

    it("throws when creation fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library limit reached"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(createContent(1, "text", "Hi", null)).rejects.toThrow("Library limit reached");
    });

    it("creates url content with url_value and thumbnail_path", async () => {
      const content = createTestContent({
        id: asContentId(6),
        content_type: "url",
        url_value: "https://example.com",
        thumbnail_path: "/thumb.png",
        note_text: "Example URL",
      });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "url", null, null, "Example URL", "https://example.com", "/thumb.png");

      expect(mockInvoke).toHaveBeenCalledWith("create_content", {
        input: {
          library_id: asLibraryId(1),
          content_type: "url",
          text_value: null,
          file_path: null,
          note_text: "Example URL",
          url_value: "https://example.com",
          thumbnail_path: "/thumb.png",
          rapid_alias: null,
        },
      });
      expect(result.content_type).toBe("url");
      expect(result.url_value).toBe("https://example.com");
      expect(result.thumbnail_path).toBe("/thumb.png");
    });

    it("creates url content without optional thumbnail", async () => {
      const content = createTestContent({ id: asContentId(7), content_type: "url", url_value: "https://test.com" });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "url", null, null, null, "https://test.com", null);

      expect(mockInvoke).toHaveBeenCalledWith(
        "create_content",
        expect.objectContaining({
          input: expect.objectContaining({ url_value: "https://test.com", thumbnail_path: null }),
        }),
      );
      expect(result.content_type).toBe("url");
      expect(result.url_value).toBe("https://test.com");
    });
  });

  describe("editContent", () => {
    it("sends fields, tags, alias and thumbnail in one IPC and returns the committed record", async () => {
      const input = {
        id: asContentId(1),
        text_value: "new",
        note_text: "note",
        file_path: null,
        url_value: null,
        thumbnail_path: null,
        tags: ["new"],
        rapid_alias: "alias",
      };
      const content = createTestContent({ ...input });
      const committed = { content, truncated_tags: [] };
      mockInvoke.mockResolvedValueOnce(committed);
      expect(await editContent(input)).toEqual(committed);
      expect(mockInvoke).toHaveBeenCalledExactlyOnceWith("edit_content", { input });
    });

    it("propagates transaction rejection without another write", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Alias already in use"));
      await expect(
        editContent({
          id: asContentId(1),
          text_value: "new",
          file_path: null,
          note_text: null,
          url_value: null,
          thumbnail_path: null,
          tags: ["new"],
          rapid_alias: "taken",
        }),
      ).rejects.toThrow("Alias already in use");
      expect(mockInvoke).toHaveBeenCalledOnce();
    });
  });

  describe("setContentTags", () => {
    it("sets tags on a content item and returns updated content with truncated_tags", async () => {
      const content = createTestContent({ id: asContentId(1), tags: ["important", "work"] });
      const mockResult = { content, truncated_tags: [] };
      mockInvoke.mockResolvedValueOnce(mockResult);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await setContentTags(1, ["important", "work"]);

      expect(mockInvoke).toHaveBeenCalledWith("set_content_tags", {
        input: { id: asContentId(1), tags: ["important", "work"] },
      });
      expect(result.content.tags).toEqual(["important", "work"]);
      expect(result.truncated_tags).toEqual([]);
    });

    it("clears all tags with an empty array", async () => {
      const content = createTestContent({ id: asContentId(1), tags: [] });
      const mockResult = { content, truncated_tags: [] };
      mockInvoke.mockResolvedValueOnce(mockResult);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await setContentTags(1, []);

      expect(result.content.tags).toEqual([]);
      expect(result.truncated_tags).toEqual([]);
    });

    it("throws when tag update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Tag update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(setContentTags(1, ["tag1"])).rejects.toThrow("Tag update failed");
    });
  });

  describe("updateContentsPositions", () => {
    it("sends batch position updates for a library", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await updateContentsPositions(5, [
        { id: asContentId(1), position: 0 },
        { id: asContentId(2), position: 1 },
      ]);

      expect(mockInvoke).toHaveBeenCalledWith("update_contents_positions", {
        input: {
          library_id: asLibraryId(5),
          positions: [
            { id: asContentId(1), position: 0 },
            { id: asContentId(2), position: 1 },
          ],
        },
      });
    });

    it("handles empty positions array", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await updateContentsPositions(5, []);

      expect(mockInvoke).toHaveBeenCalledWith("update_contents_positions", {
        input: { library_id: asLibraryId(5), positions: [] },
      });
    });

    it("throws when batch update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Batch update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateContentsPositions(1, [{ id: asContentId(1), position: 0 }])).rejects.toThrow(
        "Batch update failed",
      );
    });
  });
});
