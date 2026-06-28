import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureAndSavePageThumbnail } from "../components/modals/shared/captureAndSavePageThumbnail";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("captureAndSavePageThumbnail", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it("invokes capture_and_save_url_thumbnail with the URL and returns the saved path", async () => {
    mockInvoke.mockResolvedValueOnce("/path/to/thumb.jpg");

    const result = await captureAndSavePageThumbnail("https://example.com");

    expect(result).toBe("/path/to/thumb.jpg");
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("capture_and_save_url_thumbnail", {
      input: { url: "https://example.com" },
    });
  });

  it("propagates errors from capture_and_save_url_thumbnail", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("navigation failed"));

    await expect(captureAndSavePageThumbnail("https://bad.example")).rejects.toThrow("navigation failed");
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("capture_and_save_url_thumbnail", {
      input: { url: "https://bad.example" },
    });
  });
});
