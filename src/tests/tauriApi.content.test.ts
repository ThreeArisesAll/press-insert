import { asContentId, asLibraryId, Content } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getContent,
  getContents,
  toggleContentStar,
  updateContent,
  updateContentRapidId,
  deleteContent,
  moveContentToLibrary,
  reorderContents,
} from "../api";
import { createTestContent } from "./helpers/searchTestData";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("tauri API content operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("updateContent", () => {
    it("merges unchanged editable fields from the latest content snapshot", async () => {
      const existingContent = createTestContent({
        id: asContentId(7),
        text_value: "Original",
        file_path: "old.png",
        note_text: "note",
      });
      const updatedContent = { ...existingContent, text_value: "Updated", updated_at: existingContent.updated_at + 1 };

      mockInvoke.mockResolvedValueOnce(existingContent).mockResolvedValueOnce(updatedContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(7, { text_value: "Updated" });

      expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_content", { id: asContentId(7) });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content", {
        input: {
          id: asContentId(7),
          text_value: "Updated",
          file_path: existingContent.file_path,
          note_text: existingContent.note_text,
          url_value: existingContent.url_value,
          thumbnail_path: existingContent.thumbnail_path,
        },
      });
      expect(result).toEqual(updatedContent);
    });

    it("skips editable-field writes when only the star state changes", async () => {
      const existingContent = createTestContent({ id: asContentId(9), is_starred: false });
      const updatedContent = { ...existingContent, is_starred: true, updated_at: existingContent.updated_at + 1 };

      mockInvoke.mockResolvedValueOnce(existingContent).mockResolvedValueOnce(updatedContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(9, { is_starred: true });

      expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_content", { id: asContentId(9) });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content_starred", {
        input: { id: asContentId(9), is_starred: true },
      });
      expect(mockInvoke).toHaveBeenCalledTimes(2);
      expect(result).toEqual(updatedContent);
    });

    it("updates position within the same library", async () => {
      const content = createTestContent({ id: asContentId(5), position: 0 });

      mockInvoke.mockResolvedValueOnce(content);
      mockInvoke.mockResolvedValueOnce(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(5, { position: 3 });

      expect(mockInvoke).toHaveBeenCalledWith("get_content", { id: asContentId(5) });
      expect(mockInvoke).toHaveBeenCalledWith("update_content_position", {
        input: { id: asContentId(5), position: 3 },
      });
      expect(result.position).toBe(3);
    });

    it("throws when content not found", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Content not found"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateContent(999, { text_value: "Updated" })).rejects.toThrow("Content 999 not found");
    });

    it("throws when position update fails after successful get", async () => {
      const content = createTestContent({ id: asContentId(1) });

      mockInvoke.mockResolvedValueOnce(content);
      mockInvoke.mockRejectedValueOnce(new Error("Position update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateContent(1, { position: 5 })).rejects.toThrow("Position update failed");
    });

    it("calls update_content_rapid_id when rapid_id is provided", async () => {
      const existingContent = createTestContent({ id: asContentId(3), rapid_id: asContentId(1) });
      const rapidIdUpdatedContent = {
        ...existingContent,
        rapid_id: asContentId(42),
        updated_at: existingContent.updated_at + 1,
      };

      mockInvoke.mockResolvedValueOnce(existingContent).mockResolvedValueOnce(rapidIdUpdatedContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(3, { rapid_id: asContentId(42) });

      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", {
        input: { id: asContentId(3), rapid_id: asContentId(42) },
      });
      expect(result.rapid_id).toBe(42);
    });

    it("calls update_content_rapid_id after editable fields and star updates", async () => {
      const existingContent = createTestContent({
        id: asContentId(5),
        text_value: "old",
        is_starred: false,
        rapid_id: asContentId(1),
      });
      const fieldUpdated = { ...existingContent, text_value: "new", updated_at: existingContent.updated_at + 1 };
      const starredUpdated = { ...fieldUpdated, is_starred: true, updated_at: fieldUpdated.updated_at + 1 };
      const rapidIdUpdated = {
        ...starredUpdated,
        rapid_id: asContentId(99),
        updated_at: starredUpdated.updated_at + 1,
      };

      mockInvoke
        .mockResolvedValueOnce(existingContent)
        .mockResolvedValueOnce(fieldUpdated)
        .mockResolvedValueOnce(starredUpdated)
        .mockResolvedValueOnce(rapidIdUpdated);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContent(5, { text_value: "new", is_starred: true, rapid_id: asContentId(99) });

      expect(mockInvoke).toHaveBeenNthCalledWith(
        2,
        "update_content",
        expect.objectContaining({ input: expect.objectContaining({ id: asContentId(5), text_value: "new" }) }),
      );
      expect(mockInvoke).toHaveBeenNthCalledWith(3, "update_content_starred", {
        input: { id: asContentId(5), is_starred: true },
      });
      expect(mockInvoke).toHaveBeenNthCalledWith(4, "update_content_rapid_id", {
        input: { id: asContentId(5), rapid_id: asContentId(99) },
      });
      expect(result.rapid_id).toBe(99);
    });

    it("skips rapid_id update when not provided in updates", async () => {
      const existingContent = createTestContent({ id: asContentId(2) });
      const updatedContent = { ...existingContent, text_value: "Updated", updated_at: existingContent.updated_at + 1 };

      mockInvoke.mockResolvedValueOnce(existingContent).mockResolvedValueOnce(updatedContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await updateContent(2, { text_value: "Updated" });

      expect(mockInvoke).not.toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    });

    it("throws when rapid_id update fails after editable fields and star succeed", async () => {
      const existingContent = createTestContent({
        id: asContentId(5),
        text_value: "old",
        is_starred: false,
        rapid_id: asContentId(1),
      });
      const fieldUpdated = { ...existingContent, text_value: "new", updated_at: existingContent.updated_at + 1 };
      const starredUpdated = { ...fieldUpdated, is_starred: true, updated_at: fieldUpdated.updated_at + 1 };

      mockInvoke
        .mockResolvedValueOnce(existingContent)
        .mockResolvedValueOnce(fieldUpdated)
        .mockResolvedValueOnce(starredUpdated)
        .mockRejectedValueOnce(new Error("Rapid ID 99 is already in use"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const updatePromise = updateContent(5, { text_value: "new", is_starred: true, rapid_id: asContentId(99) });
      await expect(updatePromise).rejects.toThrow("Rapid ID 99 is already in use");

      expect(mockInvoke).toHaveBeenCalledWith("update_content", expect.any(Object));
      expect(mockInvoke).toHaveBeenCalledWith("update_content_starred", expect.any(Object));
      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", expect.any(Object));
    });
  });

  describe("updateContentRapidId", () => {
    it("invokes update_content_rapid_id with correct input", async () => {
      const updatedContent = createTestContent({ id: asContentId(3), rapid_id: asContentId(42) });

      mockInvoke.mockResolvedValueOnce(updatedContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateContentRapidId(3, 42);

      expect(mockInvoke).toHaveBeenCalledWith("update_content_rapid_id", {
        input: { id: asContentId(3), rapid_id: asContentId(42) },
      });
      expect(result.rapid_id).toBe(42);
    });

    it("propagates duplicate rapid_id errors from backend", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Rapid ID 42 is already in use"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateContentRapidId(5, 42)).rejects.toThrow("Rapid ID 42 is already in use");
    });

    it("propagates validation errors for non-positive rapid_id", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Rapid ID must be a positive integer"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateContentRapidId(5, 0)).rejects.toThrow("Rapid ID must be a positive integer");
    });
  });

  describe("getContent", () => {
    it("returns null for not-found content lookup errors", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("No rows returned"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContent(99)).resolves.toBeNull();
    });
  });

  describe("getContents", () => {
    it("fetches contents for a specific library", async () => {
      const contents = [createTestContent({ id: asContentId(1), library_id: asLibraryId(5), text_value: "First" })];

      mockInvoke.mockResolvedValueOnce(contents);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await getContents(5);

      expect(mockInvoke).toHaveBeenCalledWith("get_contents", { libraryId: asLibraryId(5) });
      expect(result).toEqual(contents);
    });

    it("throws when get_contents fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not found"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getContents(999)).rejects.toThrow("Library not found");
    });
  });

  describe("toggleContentStar", () => {
    it("toggles star from false to true", async () => {
      const unstarredContent = createTestContent({ id: asContentId(7), is_starred: false });
      const starredContent = { ...unstarredContent, is_starred: true };

      mockInvoke.mockResolvedValueOnce(unstarredContent).mockResolvedValueOnce(starredContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await toggleContentStar(7);

      expect(mockInvoke).toHaveBeenCalledWith("get_content", { id: asContentId(7) });
      expect(mockInvoke).toHaveBeenCalledWith("update_content_starred", {
        input: { id: asContentId(7), is_starred: true },
      });
      expect(result.is_starred).toBe(true);
    });

    it("toggles star from true to false", async () => {
      const starredContent = createTestContent({ id: asContentId(7), is_starred: true });
      const unstarredContent = { ...starredContent, is_starred: false };

      mockInvoke.mockResolvedValueOnce(starredContent).mockResolvedValueOnce(unstarredContent);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await toggleContentStar(7);

      expect(mockInvoke).toHaveBeenCalledWith("update_content_starred", {
        input: { id: asContentId(7), is_starred: false },
      });
      expect(result.is_starred).toBe(false);
    });

    it("throws a not-found error when toggling star on missing content", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("content not found"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(toggleContentStar(42)).rejects.toThrow("Content 42 not found");
    });

    it("throws when update_content_starred fails", async () => {
      const content = createTestContent({ id: asContentId(5), is_starred: false });

      mockInvoke.mockResolvedValueOnce(content).mockRejectedValueOnce(new Error("Star update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(toggleContentStar(5)).rejects.toThrow("Star update failed");
    });
  });

  describe("deleteContent", () => {
    it("calls delete_content command", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await deleteContent(42);

      expect(mockInvoke).toHaveBeenCalledWith("delete_content", { id: asContentId(42) });
    });

    it("throws when delete_content fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Delete operation failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(deleteContent(42)).rejects.toThrow("Delete operation failed");
    });
  });

  describe("moveContentToLibrary", () => {
    it("calls move_content_to_library for cross-library move", async () => {
      const movedContent = createTestContent({
        id: asContentId(10),
        library_id: asLibraryId(2),
        text_value: "Moved content",
      });

      mockInvoke.mockResolvedValueOnce(movedContent);

      const result = await moveContentToLibrary(asContentId(10), asLibraryId(2));

      expect(mockInvoke).toHaveBeenCalledWith("move_content_to_library", {
        input: { content_id: asContentId(10), new_library_id: asLibraryId(2) },
      });
      expect(mockInvoke).not.toHaveBeenCalledWith("update_content_position", expect.anything());
      expect(result.library_id).toBe(2);
    });

    it("throws when cross-library move fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Move operation failed"));

      await expect(moveContentToLibrary(asContentId(1), asLibraryId(2))).rejects.toThrow("Move operation failed");
    });
  });

  describe("reorderContents", () => {
    it("updates all positions", async () => {
      mockInvoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await reorderContents([1, 2]);

      expect(mockInvoke).toHaveBeenCalledTimes(2);
      expect(mockInvoke).toHaveBeenNthCalledWith(1, "update_content_position", {
        input: { id: asContentId(1), position: 0 },
      });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content_position", {
        input: { id: asContentId(2), position: 1 },
      });
    });

    it("handles empty content ID list", async () => {
      await reorderContents([]);

      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("throws when position update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Position update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(reorderContents([1, 2])).rejects.toThrow("Position update failed");
    });
  });
});
