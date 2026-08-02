import { describe, expect, it } from "vitest";
import { setOutputLanguageVariant } from "../lib/types";

describe("setOutputLanguageVariant", () => {
  it("sets and changes a regional output convention without mutating the current value", () => {
    const current = { en: "en-US" };

    const result = setOutputLanguageVariant(current, "en", "en-GB");

    expect(result).toEqual({ en: "en-GB" });
    expect(current).toEqual({ en: "en-US" });
  });

  it("removes the family override when Auto is selected", () => {
    const result = setOutputLanguageVariant({ en: "en-GB", zh: "zh-Hant-TW" }, "en", "");

    expect(result).toEqual({ zh: "zh-Hant-TW" });
  });
});
