import { describe, expect, it } from "vitest";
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
});
