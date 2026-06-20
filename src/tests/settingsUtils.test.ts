import { describe, expect, it } from "vitest";
import { clamp, sanitizeNumberInput } from "../components/modals/settings/utils";

describe("clamp", () => {
  it("returns value when within range", () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });

  it("clamps to min", () => {
    expect(clamp(-3, 0, 10)).toBe(0);
  });

  it("clamps to max", () => {
    expect(clamp(99, 0, 10)).toBe(10);
  });
});

describe("sanitizeNumberInput", () => {
  it("clamps valid integer within range", () => {
    expect(sanitizeNumberInput("500", 1, 200000)).toBe(500);
  });

  it("clamps below min to min", () => {
    expect(sanitizeNumberInput("0", 1, 200000)).toBe(1);
  });

  it("clamps above max to max", () => {
    expect(sanitizeNumberInput("999999999", 1, 200000)).toBe(200000);
  });

  it("clamps negative to min", () => {
    expect(sanitizeNumberInput("-50", 0, 600000)).toBe(0);
  });

  it("returns clamped zero for empty string", () => {
    expect(sanitizeNumberInput("", 1, 200000)).toBe(1);
    expect(sanitizeNumberInput("   ", 0, 600000)).toBe(0);
  });

  it("returns clamped zero for invalid input", () => {
    expect(sanitizeNumberInput("abc", 1, 200000)).toBe(1);
  });

  it("enforces integer parsing by default", () => {
    expect(sanitizeNumberInput("1.9", 1, 200000)).toBe(1);
  });

  it("parses float when isInteger is false", () => {
    expect(sanitizeNumberInput("0.3", 0, 2, false)).toBe(0.3);
  });

  it("clamps float above max", () => {
    expect(sanitizeNumberInput("5", 0, 2, false)).toBe(2);
  });

  it("clamps float below min", () => {
    expect(sanitizeNumberInput("-1", 0, 2, false)).toBe(0);
  });

  it("returns clamped zero for empty float input", () => {
    expect(sanitizeNumberInput("", 0, 2, false)).toBe(0);
  });
});
