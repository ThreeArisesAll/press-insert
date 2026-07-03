import type { TemplateValues } from "../store/useTemplateVariablesStore";

export interface TemplateValuesValidationResult {
  errorMessage: string | null;
  firstMissingVariable: string | null;
  /** Values passed through as-is (no trimming). Leading/trailing whitespace
   *  entered by the user is preserved for content fidelity (P2-1 fix). */
  validatedValues: TemplateValues;
}

export function getTemplateVariableRequiredError(variable: string): string {
  return `Please provide a value for "${variable}".`;
}

/**
 * Validate template values - allows empty values to pass through.
 * Empty values will be replaced with empty strings during rendering.
 *
 * Values are **not** trimmed. Leading/trailing whitespace is preserved
 * so that users can intentionally enter spaces (e.g. for alignment).
 */
export function validateTemplateValues(variables: string[], values: TemplateValues): TemplateValuesValidationResult {
  // Empty values are allowed - they will be replaced with empty strings.
  // Only truly missing variables (not in values at all) cause an error.
  const firstMissingVariable = variables.find((variable) => !(variable in values)) ?? null;

  return {
    errorMessage: firstMissingVariable ? getTemplateVariableRequiredError(firstMissingVariable) : null,
    firstMissingVariable,
    validatedValues: { ...values },
  };
}
