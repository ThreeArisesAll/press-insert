import { describe, expect, it } from "vitest";
import { getTemplateVariableRequiredError, validateTemplateValues } from "../utils/templateVariableValues";

describe("templateVariableValues helpers", () => {
  it("preserves whitespace in values without trimming", () => {
    // P2-1 fix: leading/trailing whitespace is preserved for content fidelity.
    expect(validateTemplateValues(["name", "tone"], { name: " Alice ", tone: " friendly  " })).toEqual({
      errorMessage: null,
      firstMissingVariable: null,
      validatedValues: { name: " Alice ", tone: " friendly  " },
    });
  });

  it("allows empty and whitespace-only values - they pass through as-is", () => {
    // Empty/whitespace values are allowed - they will be replaced with empty strings
    expect(validateTemplateValues(["name", "tone"], { name: "   ", tone: " warm " })).toEqual({
      errorMessage: null,
      firstMissingVariable: null,
      validatedValues: { name: "   ", tone: " warm " },
    });
  });

  it("returns error only for variables not present in values at all", () => {
    // Only truly missing variables (not in values object) cause an error
    expect(validateTemplateValues(["name", "tone", "missing"], { name: "Alice", tone: "" })).toEqual({
      errorMessage: getTemplateVariableRequiredError("missing"),
      firstMissingVariable: "missing",
      validatedValues: { name: "Alice", tone: "" },
    });
  });

  it("returns values with no error when every variable is resolved", () => {
    expect(validateTemplateValues(["name", "tone"], { name: " Alice ", tone: " warm " })).toEqual({
      errorMessage: null,
      firstMissingVariable: null,
      validatedValues: { name: " Alice ", tone: " warm " },
    });
  });
});
