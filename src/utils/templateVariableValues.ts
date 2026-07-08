import type { TemplateValues } from "../store/useTemplateVariablesStore";

export interface TemplateValuesValidationResult {
  errorMessage: string | null;
  firstMissingVariable: string | null;
  validatedValues: TemplateValues;
}

export function getTemplateVariableRequiredError(variable: string): string {
  return `Please provide a value for "${variable}".`;
}

export function validateTemplateValues(variables: string[], values: TemplateValues): TemplateValuesValidationResult {
  const firstMissingVariable = variables.find((variable) => !(variable in values)) ?? null;

  return {
    errorMessage: firstMissingVariable ? getTemplateVariableRequiredError(firstMissingVariable) : null,
    firstMissingVariable,
    validatedValues: { ...values },
  };
}
