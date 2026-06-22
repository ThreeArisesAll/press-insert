import { afterEach, describe, expect, it, vi } from "vitest";
import { generateStylePackNameSuffix } from "../components/modals/settings/components/StylePacks";

/**
 * RFC 4122 v4 UUID: version nibble is 4, variant nibble is 8-b.
 * Format: xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx where y in {8,9,a,b}.
 */
const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("generateStylePackNameSuffix", () => {
  it("returns a string matching the UUID v4 format", () => {
    const value = generateStylePackNameSuffix();
    expect(typeof value).toBe("string");
    expect(value).toMatch(UUID_V4_REGEX);
  });

  it("produces unique values across many invocations", () => {
    const samples = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      samples.add(generateStylePackNameSuffix());
    }
    // With 128 bits of entropy, collisions across 500 draws are astronomically
    // unlikely; this guards against a degenerate constant-return bug.
    expect(samples.size).toBe(500);
  });

  it("always sets the version nibble to 4 and the variant nibble to 8-b", () => {
    for (let i = 0; i < 200; i += 1) {
      const value = generateStylePackNameSuffix();
      expect(value[14]).toBe("4");
      expect("89ab").toContain(value[19]);
    }
  });

  describe("fallback path (crypto.randomUUID unavailable)", () => {
    const originalRandomUUID = typeof crypto !== "undefined" ? crypto.randomUUID : undefined;

    afterEach(() => {
      if (typeof crypto !== "undefined") {
        Object.defineProperty(crypto, "randomUUID", { value: originalRandomUUID, configurable: true, writable: true });
      }
      vi.unstubAllGlobals();
    });

    it("produces valid UUID v4 when crypto.randomUUID is not a function", () => {
      Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true, writable: true });
      for (let i = 0; i < 200; i += 1) {
        const value = generateStylePackNameSuffix();
        expect(value).toMatch(UUID_V4_REGEX);
        expect(value[14]).toBe("4");
        expect("89ab").toContain(value[19]);
      }
    });

    it("produces valid UUID v4 when crypto is entirely undefined", () => {
      vi.stubGlobal("crypto", undefined);
      for (let i = 0; i < 200; i += 1) {
        const value = generateStylePackNameSuffix();
        expect(value).toMatch(UUID_V4_REGEX);
        expect(value[14]).toBe("4");
        expect("89ab").toContain(value[19]);
      }
    });

    it("does not throw a ReferenceError when crypto is undefined", () => {
      vi.stubGlobal("crypto", undefined);
      expect(() => generateStylePackNameSuffix()).not.toThrow();
    });
  });
});
