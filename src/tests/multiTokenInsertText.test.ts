import { describe, expect, it } from "vitest";
import { commitSeparatorInput, joinMultiTokenTextParts, separatorToDisplay } from "../utils/multiTokenInsertText";

describe("joinMultiTokenTextParts", () => {
  it("joins parts with the given separator", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], " ")).toBe("Alpha Beta");
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], ", ")).toBe("Alpha, Beta");
    expect(joinMultiTokenTextParts(["a", "b", "c"], "-")).toBe("a-b-c");
  });

  it("defaults to a single space separator", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"])).toBe("Alpha Beta");
  });

  it("concatenates directly with an empty separator", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], "")).toBe("AlphaBeta");
  });

  it("performs no boundary checks — separator is inserted verbatim", () => {
    expect(joinMultiTokenTextParts(["Alpha ", "Beta"], " ")).toBe("Alpha  Beta");
    expect(joinMultiTokenTextParts(["Alpha", " Beta"], " ")).toBe("Alpha  Beta");
    expect(joinMultiTokenTextParts(["Alpha.", "Beta"], " ")).toBe("Alpha. Beta");
  });

  it("keeps single-part text unchanged", () => {
    expect(joinMultiTokenTextParts(["Only one"], " ")).toBe("Only one");
    expect(joinMultiTokenTextParts(["Done!"], "")).toBe("Done!");
  });

  it("appends sentenceEnd to the result when provided", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], " ", "。")).toBe("Alpha Beta。");
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], ", ", ". ")).toBe("Alpha, Beta. ");
    expect(joinMultiTokenTextParts(["Done!"], "", "。")).toBe("Done!。");
  });

  it("does not append anything when sentenceEnd is empty", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], " ", "")).toBe("Alpha Beta");
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], "", "")).toBe("AlphaBeta");
  });

  it("defaults sentenceEnd to empty (no suffix)", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], " ")).toBe("Alpha Beta");
  });
});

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
