/**
 * Unit tests for CreateContentModal URL thumbnail auto-fetch behavior
 *
 * Covers the fetchUrlThumbnail function added in commit 876851f:
 * - Successful thumbnail fetch: invoke → save → update
 * - Error recovery: each step failure is caught, logged, and notified
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchUrlThumbnail } from "../components/modals/CreateContentModal";

const mockInvoke = vi.fn();
const mockSavePageThumbnail = vi.fn();
const mockUpdateContentThumbnail = vi.fn();
const mockEnqueue = vi.fn();
const mockConsoleError = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));
vi.mock("../api", () => ({
  savePageThumbnail: (...args: unknown[]) => mockSavePageThumbnail(...args),
  updateContentThumbnail: (...args: unknown[]) => mockUpdateContentThumbnail(...args),
}));
vi.mock("../store", () => ({ useNotificationStore: { getState: () => ({ enqueue: mockEnqueue }) } }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("console", { ...console, error: mockConsoleError });
});

describe("fetchUrlThumbnail", () => {
  const contentId = 42;
  const url = "https://example.com";
  const pngBytes = [137, 80, 78, 71, 13, 10, 26, 10]; // minimal PNG magic bytes
  const savedPath = "/path/to/thumbnail.png";

  it("captures screenshot, saves thumbnail, and updates content on success", async () => {
    mockInvoke.mockResolvedValueOnce({ png_bytes: pngBytes, url });
    mockSavePageThumbnail.mockResolvedValueOnce(savedPath);
    mockUpdateContentThumbnail.mockResolvedValueOnce({} as never);

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await fetchUrlThumbnail(contentId, url);

    // invoke → savePageThumbnail → updateContentThumbnail
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("capture_page_screenshot", { input: { url } });

    expect(mockSavePageThumbnail).toHaveBeenCalledTimes(1);
    const savedFile = mockSavePageThumbnail.mock.calls[0][0] as File;
    expect(savedFile.name).toBe("page_screenshot.png");
    expect(savedFile.type).toBe("image/png");

    expect(mockUpdateContentThumbnail).toHaveBeenCalledTimes(1);
    expect(mockUpdateContentThumbnail).toHaveBeenCalledWith(contentId, savedPath);

    // No errors
    expect(mockConsoleError).not.toHaveBeenCalled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("handles screenshot capture failure gracefully", async () => {
    const errorMsg = "Failed to load page";
    mockInvoke.mockRejectedValueOnce(new Error(errorMsg));

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await fetchUrlThumbnail(contentId, url);

    // Error caught, logged, and notified
    expect(mockConsoleError).toHaveBeenCalledWith("Failed to auto-fetch URL thumbnail:", errorMsg);
    expect(mockEnqueue).toHaveBeenCalledWith({ message: `Failed to fetch page thumbnail: ${errorMsg}`, type: "error" });

    // No further API calls
    expect(mockSavePageThumbnail).not.toHaveBeenCalled();
    expect(mockUpdateContentThumbnail).not.toHaveBeenCalled();
  });

  it("handles non-Error screenshot failure gracefully", async () => {
    mockInvoke.mockRejectedValueOnce("string error");

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await fetchUrlThumbnail(contentId, url);

    expect(mockConsoleError).toHaveBeenCalledWith("Failed to auto-fetch URL thumbnail:", "string error");
    expect(mockEnqueue).toHaveBeenCalledWith({
      message: "Failed to fetch page thumbnail: string error",
      type: "error",
    });
  });

  it("handles thumbnail save failure gracefully", async () => {
    const errorMsg = "Disk full";
    mockInvoke.mockResolvedValueOnce({ png_bytes: pngBytes, url });
    mockSavePageThumbnail.mockRejectedValueOnce(new Error(errorMsg));

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await fetchUrlThumbnail(contentId, url);

    expect(mockConsoleError).toHaveBeenCalledWith("Failed to auto-fetch URL thumbnail:", errorMsg);
    expect(mockEnqueue).toHaveBeenCalledWith({ message: `Failed to fetch page thumbnail: ${errorMsg}`, type: "error" });

    // Screenshot was captured, but thumbnail update not attempted
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockUpdateContentThumbnail).not.toHaveBeenCalled();
  });

  it("handles thumbnail update failure gracefully", async () => {
    const errorMsg = "Database error";
    mockInvoke.mockResolvedValueOnce({ png_bytes: pngBytes, url });
    mockSavePageThumbnail.mockResolvedValueOnce(savedPath);
    mockUpdateContentThumbnail.mockRejectedValueOnce(new Error(errorMsg));

    // @ts-expect-error strictNullChecks — branded type mismatch in test
    await fetchUrlThumbnail(contentId, url);

    expect(mockConsoleError).toHaveBeenCalledWith("Failed to auto-fetch URL thumbnail:", errorMsg);
    expect(mockEnqueue).toHaveBeenCalledWith({ message: `Failed to fetch page thumbnail: ${errorMsg}`, type: "error" });

    // Screenshot and save completed, update failed
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockSavePageThumbnail).toHaveBeenCalledTimes(1);
    expect(mockUpdateContentThumbnail).toHaveBeenCalledTimes(1);
  });
});
