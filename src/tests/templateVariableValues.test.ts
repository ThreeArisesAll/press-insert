import { describe, expect, it } from "vitest";
import {
  getTemplateVariableRequiredError,
  trimTemplateValues,
  validateTemplateValues,
} from "../utils/templateVariableValues";

describe("templateVariableValues helpers", () => {
  it("trims all template values without changing keys", () => {
    expect(
      trimTemplateValues({
        name: " Alice ",
        tone: " friendly  ",
      })
    ).toEqual({
      name: "Alice",
      tone: "friendly",
    });
  });

  it("allows empty and whitespace values - they pass through as empty strings", () => {
    // Empty/whitespace values are now allowed - they will be replaced with empty strings
    expect(
      validateTemplateValues(["name", "tone"], {
        name: "   ",
        tone: " warm ",
      })
    ).toEqual({
      errorMessage: null,
      firstMissingVariable: null,
      trimmedValues: {
        name: "",
        tone: "warm",
      },
    });
  });

  it("returns error only for variables not present in values at all", () => {
    // Only truly missing variables (not in values object) cause an error
    // Note: trimmedValues only contains keys that were in the original values
    expect(
      validateTemplateValues(["name", "tone", "missing"], {
        name: "Alice",
        tone: "",
      })
    ).toEqual({
      errorMessage: getTemplateVariableRequiredError("missing"),
      firstMissingVariable: "missing",
      trimmedValues: {
        name: "Alice",
        tone: "",
      },
    });
  });

  it("returns trimmed values with no error when every variable is resolved", () => {
    expect(
      validateTemplateValues(["name", "tone"], {
        name: " Alice ",
        tone: " warm ",
      })
    ).toEqual({
      errorMessage: null,
      firstMissingVariable: null,
      trimmedValues: {
        name: "Alice",
        tone: "warm",
      },
    });
  });
});
