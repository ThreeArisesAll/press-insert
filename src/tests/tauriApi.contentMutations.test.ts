import { beforeEach, describe, expect, it, vi } from "vitest";
import { contentApi } from "../api/content";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe("contentApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("move - same library reordering", () => {
    it("updates position when moving within the same library", async () => {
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

      mockInvoke.mockResolvedValueOnce(undefined);
      mockInvoke.mockResolvedValueOnce({ ...content, position: 3 });

      const result = await contentApi.move(5, 1, 1, 3);

      expect(mockInvoke).toHaveBeenCalledWith("update_content_position", {
        input: {
          id: 5,
          position: 3,
        },
      });
      expect(mockInvoke).toHaveBeenCalledWith("get_content", { id: 5 });
      expect(result.position).toBe(3);
    });
  });

  describe("move - cross library", () => {
    it("calls move_content_to_library for different libraries", async () => {
      const movedContent = {
        id: 10,
        rapid_id: 10,
        library_id: 2,
        content_type: "text" as const,
        text_value: "Moved content",
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        tags: [],
        is_starred: false,
        position: 0,
        created_at: 1,
        updated_at: 2,
      };

      mockInvoke.mockResolvedValueOnce(movedContent);

      const result = await contentApi.move(10, 1, 2, 0);

      expect(mockInvoke).toHaveBeenCalledWith("move_content_to_library", {
        input: {
          content_id: 10,
          new_library_id: 2,
        },
      });
      expect(mockInvoke).not.toHaveBeenCalledWith("update_content_position", expect.anything());
      expect(result.library_id).toBe(2);
    });
  });

  describe("reorder", () => {
    it("updates all positions and returns refreshed contents", async () => {
      const reorderedContents = [
        {
          id: 1,
          rapid_id: 1,
          library_id: 1,
          content_type: "text" as const,
          text_value: "First",
          image_path: null,
          video_path: null,
          audio_path: null,
          note_text: null,
          tags: [],
          is_starred: false,
          position: 0,
          created_at: 1,
          updated_at: 1,
        },
        {
          id: 2,
          rapid_id: 2,
          library_id: 1,
          content_type: "text" as const,
          text_value: "Second",
          image_path: null,
          video_path: null,
          audio_path: null,
          note_text: null,
          tags: [],
          is_starred: false,
          position: 1,
          created_at: 1,
          updated_at: 1,
        },
      ];

      mockInvoke
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(reorderedContents);

      const result = await contentApi.reorder(1, [1, 2]);

      expect(mockInvoke).toHaveBeenCalledTimes(3);
      expect(mockInvoke).toHaveBeenNthCalledWith(1, "update_content_position", {
        input: { id: 1, position: 0 },
      });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content_position", {
        input: { id: 2, position: 1 },
      });
      expect(result).toEqual(reorderedContents);
    });

    it("handles empty content ID list", async () => {
      mockInvoke.mockResolvedValueOnce([]);

      const result = await contentApi.reorder(1, []);

      expect(mockInvoke).toHaveBeenCalledWith("get_contents", { libraryId: 1 });
      expect(mockInvoke).not.toHaveBeenCalledWith("update_content_position", expect.anything());
      expect(result).toEqual([]);
    });
  });

  describe("toggleStar", () => {
    it("toggles star from false to true", async () => {
      const unstarredContent = {
        id: 7,
        rapid_id: 7,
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

      const starredContent = { ...unstarredContent, is_starred: true };

      mockInvoke.mockResolvedValueOnce(unstarredContent).mockResolvedValueOnce(starredContent);

      const result = await contentApi.toggleStar(7);

      expect(mockInvoke).toHaveBeenCalledWith("get_content", { id: 7 });
      expect(mockInvoke).toHaveBeenCalledWith("update_content_starred", {
        input: { id: 7, is_starred: true },
      });
      expect(result.is_starred).toBe(true);
    });

    it("toggles star from true to false", async () => {
      const starredContent = {
        id: 7,
        rapid_id: 7,
        library_id: 1,
        content_type: "text" as const,
        text_value: "Test",
        image_path: null,
        video_path: null,
        audio_path: null,
        note_text: null,
        tags: [],
        is_starred: true,
        position: 0,
        created_at: 1,
        updated_at: 1,
      };

      const unstarredContent = { ...starredContent, is_starred: false };

      mockInvoke.mockResolvedValueOnce(starredContent).mockResolvedValueOnce(unstarredContent);

      const result = await contentApi.toggleStar(7);

      expect(mockInvoke).toHaveBeenCalledWith("update_content_starred", {
        input: { id: 7, is_starred: false },
      });
      expect(result.is_starred).toBe(false);
    });
  });

  describe("delete", () => {
    it("calls delete_content command", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      await contentApi.delete(42);

      expect(mockInvoke).toHaveBeenCalledWith("delete_content", { id: 42 });
    });
  });

  describe("getByLibrary", () => {
    it("fetches contents for a specific library", async () => {
      const contents = [
        {
          id: 1,
          rapid_id: 1,
          library_id: 5,
          content_type: "text" as const,
          text_value: "First",
          image_path: null,
          video_path: null,
          audio_path: null,
          note_text: null,
          tags: [],
          is_starred: false,
          position: 0,
          created_at: 1,
          updated_at: 1,
        },
      ];

      mockInvoke.mockResolvedValueOnce(contents);

      const result = await contentApi.getByLibrary(5);

      expect(mockInvoke).toHaveBeenCalledWith("get_contents", { libraryId: 5 });
      expect(result).toEqual(contents);
    });
  });
});
