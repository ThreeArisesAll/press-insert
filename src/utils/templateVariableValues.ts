import type { TemplateValues } from "../store/useTemplateVariablesStore";

export interface TemplateValuesValidationResult {
  errorMessage: string | null;
  firstMissingVariable: string | null;
  trimmedValues: TemplateValues;
}

export function trimTemplateValues(values: TemplateValues): TemplateValues {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
}

export function getTemplateVariableRequiredError(variable: string): string {
  return `Please provide a value for "${variable}".`;
}

/**
 * Validate template values - allows empty values to pass through.
 * Empty values will be replaced with empty strings during rendering.
 */
export function validateTemplateValues(
  variables: string[],
  values: TemplateValues,
): TemplateValuesValidationResult {
  const trimmedValues = trimTemplateValues(values);
  // Empty values are now allowed - they will be replaced with empty strings
  // Only truly missing variables (not in values at all) would cause an error
  const firstMissingVariable = variables.find((variable) => !(variable in values)) ?? null;

  return {
    errorMessage: firstMissingVariable
      ? getTemplateVariableRequiredError(firstMissingVariable)
      : null,
    firstMissingVariable,
    trimmedValues,
  };
}
