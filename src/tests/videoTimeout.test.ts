import { describe, expect, it } from "vitest";
import { computeMetadataTimeoutMs } from "../utils/videoTimeout";

describe("videoTimeout", () => {
  describe("computeMetadataTimeoutMs", () => {
    it("returns minimum 5000ms for empty/zero size", () => {
      expect(computeMetadataTimeoutMs(0)).toBe(5000);
    });

    it("returns minimum 5000ms for small files", () => {
      expect(computeMetadataTimeoutMs(1024)).toBe(5000);
      expect(computeMetadataTimeoutMs(1024 * 1024)).toBe(5000);
    });

    it("scales linearly for large files", () => {
      // 100MB → 5s + 100MB/50MB/s = 5s + 2s = 7s
      const result = computeMetadataTimeoutMs(100 * 1024 * 1024);
      expect(result).toBe(7000);
    });

    it("caps at maximum 60000ms (60s)", () => {
      // 10GB → 5s + 10240MB/50MB/s = 5s + 204s → capped to 60s
      const result = computeMetadataTimeoutMs(10 * 1024 * 1024 * 1024);
      expect(result).toBe(60000);
    });

    it("handles exactly the cap boundary", () => {
      // 50MB/s × 55s = 2750MB → 5s + 55s = 60s (at cap)
      const bytes = 2750 * 1024 * 1024;
      expect(computeMetadataTimeoutMs(bytes)).toBe(60000);
    });
  });
});
