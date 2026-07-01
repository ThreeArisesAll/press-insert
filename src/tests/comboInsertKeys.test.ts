import { describe, expect, it } from "vitest";
import {
  COMBO_ACTIVATION_KEY,
  COMBO_ACTIVATION_KEY_NUMPAD,
  COMBO_SEPARATOR_KEY,
  COMBO_SEPARATOR_KEY_ALT,
  COMBO_SEPARATOR_KEY_NUMPAD,
  isComboActivationKey,
  isComboSeparatorKey,
  isPlusKey,
} from "../utils/comboInsertKeys";

describe("comboInsertKeys utils", () => {
  describe("isComboActivationKey", () => {
    it("recognizes main keyboard activation key", () => {
      expect(isComboActivationKey(COMBO_ACTIVATION_KEY)).toBe(true);
    });

    it("recognizes numpad activation key", () => {
      expect(isComboActivationKey(COMBO_ACTIVATION_KEY_NUMPAD)).toBe(true);
    });

    it("returns false for other keys", () => {
      expect(isComboActivationKey("+")).toBe(false);
      expect(isComboActivationKey(",")).toBe(false);
      expect(isComboActivationKey("Enter")).toBe(false);
      expect(isComboActivationKey(" ")).toBe(false);
    });
  });

  describe("isComboSeparatorKey", () => {
    it("recognizes main keyboard separator key", () => {
      expect(isComboSeparatorKey(COMBO_SEPARATOR_KEY)).toBe(true);
    });

    it("recognizes numpad separator key", () => {
      expect(isComboSeparatorKey(COMBO_SEPARATOR_KEY_NUMPAD)).toBe(true);
    });

    it("recognizes alternative separator key (comma)", () => {
      expect(isComboSeparatorKey(COMBO_SEPARATOR_KEY_ALT)).toBe(true);
      expect(isComboSeparatorKey(",")).toBe(true);
    });

    it("returns false for other keys", () => {
      expect(isComboSeparatorKey("-")).toBe(false);
      expect(isComboSeparatorKey("Enter")).toBe(false);
      expect(isComboSeparatorKey(" ")).toBe(false);
    });
  });

  describe("isPlusKey", () => {
    it("recognizes main keyboard plus key", () => {
      expect(isPlusKey(COMBO_SEPARATOR_KEY)).toBe(true);
    });

    it("recognizes numpad plus key", () => {
      expect(isPlusKey(COMBO_SEPARATOR_KEY_NUMPAD)).toBe(true);
    });

    it("recognizes alternative plus key (comma)", () => {
      expect(isPlusKey(COMBO_SEPARATOR_KEY_ALT)).toBe(true);
      expect(isPlusKey(",")).toBe(true);
    });

    it("returns false for other keys", () => {
      expect(isPlusKey("-")).toBe(false);
      expect(isPlusKey("Enter")).toBe(false);
    });
  });
});
