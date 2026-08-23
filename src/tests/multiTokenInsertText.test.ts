import { describe, expect, it } from "vitest";
import { commitSeparatorInput, separatorToDisplay } from "../utils/multiTokenInsertText";

describe("separatorToDisplay", () => {
  it("maps the default space separator to an empty string (invisible-space guard)", () => {
    expect(separatorToDisplay(" ")).toBe("");
  });

  it("passes any non-space value through unchanged", () => {
    expect(separatorToDisplay(", ")).toBe(", ");
    expect(separatorToDisplay("---")).toBe("---");
    expect(separatorToDisplay("\n")).toBe("\n");
  });

  it("passes an empty string through unchanged (not the default, but allowed)", () => {
    expect(separatorToDisplay("")).toBe("");
  });
});

describe("commitSeparatorInput", () => {
  it("falls back to a single space when the input is empty", () => {
    expect(commitSeparatorInput("")).toBe(" ");
  });

  it("preserves a non-empty value as-is", () => {
    expect(commitSeparatorInput(", ")).toBe(", ");
    expect(commitSeparatorInput(" - ")).toBe(" - ");
  });
});

describe("separator display ↔ commit round-trip", () => {
  it("default space separator displays empty and commits back to space", () => {
    const stored = " ";
    const displayed = separatorToDisplay(stored);
    expect(displayed).toBe("");
    const committed = commitSeparatorInput(displayed);
    expect(committed).toBe(" ");
  });

  it("a custom separator survives a display → commit round-trip unchanged", () => {
    const stored = ", ";
    expect(commitSeparatorInput(separatorToDisplay(stored))).toBe(", ");
  });
});
