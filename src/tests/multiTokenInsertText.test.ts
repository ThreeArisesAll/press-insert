import { describe, expect, it } from "vitest";
import { joinMultiTokenTextParts } from "../utils/multiTokenInsertText";

describe("joinMultiTokenTextParts", () => {
  it("joins with spaces and does not append punctuation", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"])).toBe("Alpha Beta");
  });

  it("keeps existing punctuation in source text unchanged", () => {
    expect(joinMultiTokenTextParts(["Alpha.", "Beta"])).toBe("Alpha. Beta");
    expect(joinMultiTokenTextParts(["Alpha\u3002", "Beta"])).toBe("Alpha\u3002 Beta");
    expect(joinMultiTokenTextParts(["Alpha?", "Beta"])).toBe("Alpha? Beta");
    expect(joinMultiTokenTextParts(["Alpha.", "Beta?"])).toBe("Alpha. Beta?");
  });

  it("respects existing whitespace edges", () => {
    expect(joinMultiTokenTextParts(["Alpha   ", "Beta"])).toBe("Alpha   Beta");
    expect(joinMultiTokenTextParts(["Alpha", "  Beta"])).toBe("Alpha  Beta");
  });

  it("keeps single-part text unchanged", () => {
    expect(joinMultiTokenTextParts(["Only one"])).toBe("Only one");
    expect(joinMultiTokenTextParts(["Done!"])).toBe("Done!");
  });

  it("can disable auto-space injection", () => {
    expect(joinMultiTokenTextParts(["Alpha", "Beta"], false)).toBe("AlphaBeta");
    expect(joinMultiTokenTextParts(["Alpha ", "Beta"], false)).toBe("Alpha Beta");
  });
});
