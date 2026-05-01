import { beforeEach, describe, expect, it, vi } from "vitest";
import { getContent, toggleContentStar, updateContent } from "../api/tauri";
import { createTestContent } from "./helpers/searchTestData";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe("tauri API content mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("merges unchanged editable fields from the latest content snapshot", async () => {
    const existingContent = createTestContent({
      id: 7,
      text_value: "Original",
      image_path: "old.png",
      note_text: "note",
      note_image_path: "note.png",
    });
    const updatedContent = {
      ...existingContent,
      text_value: "Updated",
      updated_at: existingContent.updated_at + 1,
    };

    mockInvoke
      .mockResolvedValueOnce(existingContent)
      .mockResolvedValueOnce(updatedContent);

    const result = await updateContent(7, { text_value: "Updated" });

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_content", { id: 7 });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content", {
      input: {
        id: 7,
        text_value: "Updated",
        image_path: existingContent.image_path,
        video_path: existingContent.video_path,
        audio_path: existingContent.audio_path,
        note_text: existingContent.note_text,
        note_image_path: existingContent.note_image_path,
      },
    });
    expect(result).toEqual(updatedContent);
  });

  it("skips editable-field writes when only the star state changes", async () => {
    const existingContent = createTestContent({
      id: 9,
      is_starred: false,
    });
    const updatedContent = {
      ...existingContent,
      is_starred: true,
      updated_at: existingContent.updated_at + 1,
    };

    mockInvoke
      .mockResolvedValueOnce(existingContent)
      .mockResolvedValueOnce(updatedContent);

    const result = await updateContent(9, { is_starred: true });

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_content", { id: 9 });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_content_starred", {
      input: {
        id: 9,
        is_starred: true,
      },
    });
    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(result).toEqual(updatedContent);
  });

  it("returns null for not-found content lookup errors", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("No rows returned"));

    await expect(getContent(99)).resolves.toBeNull();
  });

  it("throws a not-found error when toggling star on missing content", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("content not found"));

    await expect(toggleContentStar(42)).rejects.toThrow("Content 42 not found");
  });
});
