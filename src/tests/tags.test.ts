import { describe, expect, it } from "vitest";
import { formatTagsInput, normalizeTag, normalizeTags, parseTagsInput } from "../utils/tags";

describe("tags utils", () => {
  it("normalizes single tag", () => {
    expect(normalizeTag("  #Work ")).toBe("work");
  });

  it("normalizes and deduplicates tags", () => {
    expect(normalizeTags(["Work", " work ", "#urgent", "URGENT", ""])).toEqual(["work", "urgent"]);
  });

  it("parses comma and newline separated tags", () => {
    expect(parseTagsInput("work, urgent\ninvoice，client")).toEqual([
      "work",
      "urgent",
      "invoice",
      "client",
    ]);
  });

  it("formats tags to input value", () => {
    expect(formatTagsInput(["work", "urgent"])).toBe("work, urgent");
  });
});
