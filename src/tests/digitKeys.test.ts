import { describe, expect, it } from "vitest";
import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys";

describe("digitKeys", () => {
  describe("DIGIT_KEY_MAP", () => {
    it("contains all digit keys 0-9", () => {
      expect(DIGIT_KEY_MAP).toEqual({
        "0": "0",
        "1": "1",
        "2": "2",
        "3": "3",
        "4": "4",
        "5": "5",
        "6": "6",
        "7": "7",
        "8": "8",
        "9": "9",
      });
    });
  });

  describe("isDigitKey", () => {
    it("returns true for all digit keys", () => {
      expect(isDigitKey("0")).toBe(true);
      expect(isDigitKey("1")).toBe(true);
      expect(isDigitKey("2")).toBe(true);
      expect(isDigitKey("3")).toBe(true);
      expect(isDigitKey("4")).toBe(true);
      expect(isDigitKey("5")).toBe(true);
      expect(isDigitKey("6")).toBe(true);
      expect(isDigitKey("7")).toBe(true);
      expect(isDigitKey("8")).toBe(true);
      expect(isDigitKey("9")).toBe(true);
    });

    it("returns false for non-digit keys", () => {
      expect(isDigitKey("a")).toBe(false);
      expect(isDigitKey("z")).toBe(false);
      expect(isDigitKey("A")).toBe(false);
      expect(isDigitKey("Z")).toBe(false);
      expect(isDigitKey(" ")).toBe(false);
      expect(isDigitKey("")).toBe(false);
      expect(isDigitKey("Enter")).toBe(false);
      expect(isDigitKey("Shift")).toBe(false);
      expect(isDigitKey("10")).toBe(false);
      expect(isDigitKey("")).toBe(false);
      expect(isDigitKey("@")).toBe(false);
      expect(isDigitKey("#")).toBe(false);
    });
  });
});
