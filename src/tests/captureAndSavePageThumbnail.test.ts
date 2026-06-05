import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureAndSavePageThumbnail } from "../components/modals/shared/captureAndSavePageThumbnail";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("captureAndSavePageThumbnail", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it("invokes capture_page_screenshot, wraps the PNG bytes, and persists via save_page_thumbnail", async () => {
    mockInvoke
      .mockResolvedValueOnce({ png_bytes: [137, 80, 78, 71, 13, 10, 26, 10], url: "https://example.com" })
      .mockResolvedValueOnce("/path/to/thumb.png");

    const result = await captureAndSavePageThumbnail("https://example.com");

    expect(result).toBe("/path/to/thumb.png");
    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(mockInvoke).toHaveBeenNthCalledWith(1, "capture_page_screenshot", { input: { url: "https://example.com" } });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "save_page_thumbnail", {
      input: expect.objectContaining({ file_name: "page_screenshot.png" }),
    });
    const persisted = mockInvoke.mock.calls[1][1].input;
    expect(persisted.bytes.length).toBe(8);
  });

  it("propagates errors from capture_page_screenshot", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("navigation failed"));

    await expect(captureAndSavePageThumbnail("https://bad.example")).rejects.toThrow("navigation failed");
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("propagates errors from save_page_thumbnail", async () => {
    mockInvoke
      .mockResolvedValueOnce({ png_bytes: [1, 2, 3], url: "https://example.com" })
      .mockRejectedValueOnce(new Error("disk full"));

    await expect(captureAndSavePageThumbnail("https://example.com")).rejects.toThrow("disk full");
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });
});
