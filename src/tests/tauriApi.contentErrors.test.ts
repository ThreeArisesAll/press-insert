import { beforeEach, describe, expect, it, vi } from "vitest";
import { contentApi } from "../api/content";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe("contentApi error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("move - error scenarios", () => {
    it("throws when cross-library move fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Move operation failed"));

      await expect(contentApi.move(1, 1, 2, 0)).rejects.toThrow("Move operation failed");
    });

    it("throws when same-library position update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Position update failed"));

      await expect(contentApi.move(1, 1, 1, 5)).rejects.toThrow("Position update failed");
    });

    it("throws when get_content fails after same-library update", async () => {
      mockInvoke
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("Content not found"));

      await expect(contentApi.move(1, 1, 1, 5)).rejects.toThrow("Content not found");
    });
  });

  describe("reorder - error scenarios", () => {
    it("throws when position update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Position update failed"));

      await expect(contentApi.reorder(1, [1, 2])).rejects.toThrow("Position update failed");
    });

    it("propagates errors from get_contents after position updates", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);
      mockInvoke.mockResolvedValueOnce(undefined);
      mockInvoke.mockRejectedValueOnce(new Error("Failed to fetch updated contents"));

      await expect(contentApi.reorder(1, [1, 2])).rejects.toThrow(
        "Failed to fetch updated contents"
      );
    });
  });

  describe("toggleStar - error scenarios", () => {
    it("throws when get_content fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Content not found"));

      await expect(contentApi.toggleStar(999)).rejects.toThrow("Content not found");
    });

    it("throws when update_content_starred fails", async () => {
      const content = {
        id: 5,
        rapid_id: 5,
        library_id: 1,
        content_type: "text" as const,
        text_value: "Test",
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        tags: [],
        is_starred: false,
        position: 0,
        created_at: 1,
        updated_at: 1,
      };

      mockInvoke
        .mockResolvedValueOnce(content)
        .mockRejectedValueOnce(new Error("Star update failed"));

      await expect(contentApi.toggleStar(5)).rejects.toThrow("Star update failed");
    });
  });

  describe("delete - error scenarios", () => {
    it("throws when delete_content fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Delete operation failed"));

      await expect(contentApi.delete(42)).rejects.toThrow("Delete operation failed");
    });
  });

  describe("getByLibrary - error scenarios", () => {
    it("throws when get_contents fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not found"));

      await expect(contentApi.getByLibrary(999)).rejects.toThrow("Library not found");
    });
  });

  describe("update - error scenarios", () => {
    it("throws when initial get_content fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Content not found"));

      await expect(contentApi.update({ id: 999, text_value: "Updated" })).rejects.toThrow(
        "Content not found"
      );
    });
  });
});
