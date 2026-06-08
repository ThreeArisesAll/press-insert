import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getContent,
  getContentsBulk,
  createContent,
  updateContent,
  setContentTags,
  updateContentsPositions,
} from "../api";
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
      const contents = [createTestContent({ id: asContentId(1), library_id: asLibraryId(10) }), createTestContent({ id: asContentId(2), library_id: asLibraryId(20) })];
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

  describe("getContent - isNotFoundErrorMessage coverage", () => {
    it("returns null for lowercase 'not found' error", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("content not found"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContent(99)).resolves.toBeNull();
    });

    it("returns null for 'no rows' error", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("No rows returned"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContent(1)).resolves.toBeNull();
    });

    it("returns null for case-insensitive 'Not Found'", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Record Not Found"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContent(1)).resolves.toBeNull();
    });

    it("propagates non-not-found backend errors", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Database timeout"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContent(1)).rejects.toThrow("Database timeout");
    });

    it("propagates non-Error rejections (e.g. numeric)", async () => {
      mockInvoke.mockRejectedValueOnce(42);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContent(1)).rejects.toBe(42);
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
          image_path: null,
          video_path: null,
          audio_path: null,
          note_text: null,
          url_value: null,
          thumbnail_path: null,
        },
      });
      expect(result.content_type).toBe("text");
      expect(result.text_value).toBe("Hello");
    });

    it("creates image content with note text", async () => {
      const content = createTestContent({
        id: asContentId(2),
        content_type: "image",
        image_path: "/img.png",
        note_text: "Screenshot",
      });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "image", null, "/img.png", "Screenshot");

      expect(result.content_type).toBe("image");
      expect(result.image_path).toBe("/img.png");
      expect(result.note_text).toBe("Screenshot");
    });

    it("creates video content with video path", async () => {
      const content = createTestContent({ id: asContentId(3), content_type: "video", video_path: "/vid.mp4" });
      mockInvoke.mockResolvedValueOnce(content);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "video", null, null, null, "/vid.mp4");

      expect(result.content_type).toBe("video");
    });

    it("creates audio content with audio path", async () => {
      mockInvoke.mockResolvedValueOnce(createTestContent({ id: asContentId(4), content_type: "audio", audio_path: "/aud.mp3" }));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await createContent(1, "audio", null, null, null, null, "/aud.mp3");

      expect(result.content_type).toBe("audio");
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

      const result = await createContent(
        // @ts-expect-error strictNullChecks — branded type mismatch in test
        1,
        "url",
        null,
        null,
        "Example URL",
        null,
        null,
        "https://example.com",
        "/thumb.png",
      );

      expect(mockInvoke).toHaveBeenCalledWith("create_content", {
        input: {
          library_id: asLibraryId(1),
          content_type: "url",
          text_value: null,
          image_path: null,
          video_path: null,
          audio_path: null,
          note_text: "Example URL",
          url_value: "https://example.com",
          thumbnail_path: "/thumb.png",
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
      const result = await createContent(1, "url", null, null, null, null, null, "https://test.com", null);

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

  describe("updateContent - complex/combined scenarios", () => {
    it("applies editable field + star + position update in a single call", async () => {
      const original = createTestContent({ id: asContentId(1), text_value: "Old", is_starred: false, position: 0 });
      const afterEditable = { ...original, text_value: "New" };
      const afterStar = { ...afterEditable, is_starred: true };

      mockInvoke
        .mockResolvedValueOnce(original) // getRequiredContent
        .mockResolvedValueOnce(afterEditable) // update_content
        .mockResolvedValueOnce(afterStar) // update_content_starred
        .mockResolvedValueOnce(undefined); // update_content_position

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { text_value: "New", is_starred: true, position: 5 });

      expect(mockInvoke).toHaveBeenCalledTimes(4);
      expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_content", { id: asContentId(1) });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content", expect.anything());
      expect(mockInvoke).toHaveBeenNthCalledWith(3, "update_content_starred", { input: { id: asContentId(1), is_starred: true } });
      expect(mockInvoke).toHaveBeenNthCalledWith(4, "update_content_position", { input: { id: asContentId(1), position: 5 } });
      expect(result.position).toBe(5);
      expect(result.text_value).toBe("New");
      expect(result.is_starred).toBe(true);
    });

    it("treats position 0 as a valid update (not falsy)", async () => {
      const content = createTestContent({ id: asContentId(1), position: 5 });

      mockInvoke
        .mockResolvedValueOnce(content) // getRequiredContent
        .mockResolvedValueOnce(undefined); // update_content_position

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { position: 0 });

      expect(mockInvoke).toHaveBeenCalledWith("update_content_position", { input: { id: asContentId(1), position: 0 } });
      expect(result.position).toBe(0);
    });

    it("only calls position update when no editable or star changes", async () => {
      const content = createTestContent({ id: asContentId(1), position: 3 });
      mockInvoke.mockResolvedValueOnce(content).mockResolvedValueOnce(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await updateContent(1, { position: 1 });

      expect(mockInvoke).toHaveBeenCalledTimes(2);
      expect(mockInvoke).toHaveBeenCalledWith("get_content", { id: asContentId(1) });
      expect(mockInvoke).toHaveBeenCalledWith("update_content_position", { input: { id: asContentId(1), position: 1 } });
    });

    it("does not mutate original position when only star changes", async () => {
      const content = createTestContent({ id: asContentId(1), position: 7 });
      const starred = { ...content, is_starred: true };

      mockInvoke.mockResolvedValueOnce(content).mockResolvedValueOnce(starred);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { is_starred: true });

      expect(result.position).toBe(7);
      expect(mockInvoke).toHaveBeenCalledTimes(2);
    });

    it("does not change is_starred when not in updates", async () => {
      const content = createTestContent({ id: asContentId(1), is_starred: true });
      const updated = { ...content, text_value: "New" };

      mockInvoke.mockResolvedValueOnce(content).mockResolvedValueOnce(updated);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { text_value: "New" });

      expect(result.is_starred).toBe(true);
    });

    it("updates url_value on url content type", async () => {
      const original = createTestContent({ id: asContentId(1), content_type: "url", url_value: "https://old.com" });
      const updated = { ...original, url_value: "https://new.com", updated_at: original.updated_at + 1 };

      mockInvoke.mockResolvedValueOnce(original).mockResolvedValueOnce(updated);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { url_value: "https://new.com" });

      expect(mockInvoke).toHaveBeenCalledWith("update_content", {
        input: {
          id: asContentId(1),
          text_value: original.text_value,
          image_path: original.image_path,
          video_path: original.video_path,
          audio_path: original.audio_path,
          note_text: original.note_text,
          url_value: "https://new.com",
          thumbnail_path: original.thumbnail_path,
        },
      });
      expect(result.url_value).toBe("https://new.com");
    });

    it("preserves url_value when updating other fields", async () => {
      const original = createTestContent({
        id: asContentId(1),
        content_type: "url",
        url_value: "https://keep.com",
        note_text: "Note",
      });
      const updated = { ...original, note_text: "Updated note", updated_at: original.updated_at + 1 };

      mockInvoke.mockResolvedValueOnce(original).mockResolvedValueOnce(updated);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { note_text: "Updated note" });

      expect(mockInvoke).toHaveBeenCalledWith(
        "update_content",
        expect.objectContaining({
          input: expect.objectContaining({ url_value: "https://keep.com", note_text: "Updated note" }),
        }),
      );
      expect(result.url_value).toBe("https://keep.com");
    });

    it("clears url_value by setting to null (preserves old value due to ?? operator)", async () => {
      const original = createTestContent({ id: asContentId(1), content_type: "url", url_value: "https://to-clear.com" });
      const updated = { ...original, updated_at: original.updated_at + 1 };

      mockInvoke.mockResolvedValueOnce(original).mockResolvedValueOnce(updated);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(1, { url_value: null });

      // Note: due to ?? operator, null is treated as "no change" and preserves old value
      expect(mockInvoke).toHaveBeenCalledWith(
        "update_content",
        expect.objectContaining({ input: expect.objectContaining({ url_value: "https://to-clear.com" }) }),
      );
      expect(result.url_value).toBe("https://to-clear.com");
    });
  });

  describe("setContentTags", () => {
    it("sets tags on a content item and returns updated content with truncated_tags", async () => {
      const content = createTestContent({ id: asContentId(1), tags: ["important", "work"] });
      const mockResult = { content, truncated_tags: [] };
      mockInvoke.mockResolvedValueOnce(mockResult);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await setContentTags(1, ["important", "work"]);

      expect(mockInvoke).toHaveBeenCalledWith("set_content_tags", { input: { id: asContentId(1), tags: ["important", "work"] } });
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

      expect(mockInvoke).toHaveBeenCalledWith("update_contents_positions", { input: { library_id: asLibraryId(5), positions: [] } });
    });

    it("throws when batch update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Batch update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateContentsPositions(1, [{ id: asContentId(1), position: 0 }])).rejects.toThrow("Batch update failed");
    });
  });
});
