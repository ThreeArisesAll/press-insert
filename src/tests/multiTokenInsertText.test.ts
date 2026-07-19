import { describe, expect, it } from "vitest";
import { joinMultiTokenTextParts } from "../utils/multiTokenInsertText";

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
});
