import { describe, expect, it } from "vitest";
import { isComboActivationKey, isComboSeparatorKey } from "../utils/comboInsertKeys";

describe("comboInsertKeys utils", () => {
  describe("isComboActivationKey", () => {
    it("recognizes main keyboard activation key", () => {
      expect(isComboActivationKey("-")).toBe(true);
    });

    it("recognizes numpad activation key", () => {
      expect(isComboActivationKey("Subtract")).toBe(true);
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
      expect(isComboSeparatorKey("+")).toBe(true);
    });

    it("recognizes numpad separator key", () => {
      expect(isComboSeparatorKey("Add")).toBe(true);
    });

    it("recognizes alternative separator key (comma)", () => {
      expect(isComboSeparatorKey(",")).toBe(true);
      expect(isComboSeparatorKey(",")).toBe(true);
    });

    it("returns false for other keys", () => {
      expect(isComboSeparatorKey("-")).toBe(false);
      expect(isComboSeparatorKey("Enter")).toBe(false);
      expect(isComboSeparatorKey(" ")).toBe(false);
    });
  });
});
