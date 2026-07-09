import { beforeEach, describe, expect, it } from "vitest";
import {
  initVideoExtensions,
  isPlatformPlayableVideo,
  platformSupportedVideoExtensions,
  VIDEO_EXTENSIONS,
} from "../utils/videoCompatibility";

const TEST_CANONICAL = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv"];
const TEST_PLAYABLE = ["mp4", "mov", "m4v"];

describe("videoCompatibility", () => {
  beforeEach(() => {
    initVideoExtensions({ canonical: TEST_CANONICAL, playable: TEST_PLAYABLE });
  });

  describe("VIDEO_EXTENSIONS (canonical set)", () => {
    it("includes all 13 recognized containers", () => {
      const expected = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv"];
      for (const ext of expected) {
        expect(VIDEO_EXTENSIONS.has(ext)).toBe(true);
      }
      expect(VIDEO_EXTENSIONS.size).toBe(expected.length);
    });
  });

  describe("platformSupportedVideoExtensions", () => {
    it("returns a non-empty array", () => {
      expect(platformSupportedVideoExtensions().length).toBeGreaterThan(0);
    });

    it("every returned extension is in canonical set", () => {
      for (const ext of platformSupportedVideoExtensions()) {
        expect(VIDEO_EXTENSIONS.has(ext)).toBe(true);
      }
    });
  });

  describe("isPlatformPlayableVideo", () => {
    it("returns false for empty string", () => {
      expect(isPlatformPlayableVideo("")).toBe(false);
    });

    it("returns false for non-video extension", () => {
      expect(isPlatformPlayableVideo("png")).toBe(false);
    });

    it("returns true for mp4 on any platform", () => {
      expect(isPlatformPlayableVideo("mp4")).toBe(true);
    });

    it("is case-insensitive", () => {
      // mp4 is playable on all platforms (macos/windows/other), so it safely
      // exercises case handling without coupling to platform-specific sets.
      expect(isPlatformPlayableVideo("MP4")).toBe(true);
      expect(isPlatformPlayableVideo("Mp4")).toBe(true);
      expect(isPlatformPlayableVideo("mP4")).toBe(true);
    });
  });
});
