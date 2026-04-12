import type { TemplateValues } from '../store/useTemplateVariablesStore';

export interface TemplateValuesValidationResult {
  errorMessage: string | null;
  firstMissingVariable: string | null;
  trimmedValues: TemplateValues;
}

export function trimTemplateValues(values: TemplateValues): TemplateValues {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value.trim()]),
  );
}

export function getTemplateVariableRequiredError(variable: string): string {
  return `Please provide a value for "${variable}".`;
}

export function validateTemplateValues(
  variables: string[],
  values: TemplateValues,
): TemplateValuesValidationResult {
  const trimmedValues = trimTemplateValues(values);
  const firstMissingVariable = variables.find((variable) => !trimmedValues[variable]) ?? null;

  return {
    errorMessage: firstMissingVariable ? getTemplateVariableRequiredError(firstMissingVariable) : null,
    firstMissingVariable,
    trimmedValues,
  };
}
