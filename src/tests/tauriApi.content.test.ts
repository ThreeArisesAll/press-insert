import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContents, deleteContent, transferContentsToLibrary } from "../api";
import { createTestContent } from "./helpers/searchTestData";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("tauri API content operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  describe("transferContentsToLibrary", () => {
    it("calls transfer_contents_to_library for cross-library transfer", async () => {
      const movedContent = createTestContent({
        id: asContentId(10),
        library_id: asLibraryId(2),
        text_value: "Moved content",
      });

      mockInvoke.mockResolvedValueOnce({
        moved_content_ids: [asContentId(10)],
        content_id_watermark: 10,
        affected_libraries: [{ library_id: asLibraryId(2), contents: [movedContent] }],
      });

      const result = await transferContentsToLibrary([asContentId(10)], asLibraryId(2));

      expect(mockInvoke).toHaveBeenCalledWith("transfer_contents_to_library", {
        input: { content_ids: [asContentId(10)], new_library_id: asLibraryId(2) },
      });
      expect(result).toEqual({
        moved_content_ids: [asContentId(10)],
        content_id_watermark: 10,
        affected_libraries: [{ library_id: asLibraryId(2), contents: [movedContent] }],
      });
    });

    it("throws when cross-library transfer fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Move operation failed"));

      await expect(transferContentsToLibrary([asContentId(1)], asLibraryId(2))).rejects.toThrow(
        "Move operation failed",
      );
    });
  });
});
