import { extractTemplateVariables, type TemplateValues } from "../api";
import { useTemplateVariablesStore } from "../store";

export type { TemplateValues };

export const EMPTY_TEMPLATE_VALUES: TemplateValues = {};

export async function resolveTemplateValuesForText(text: string): Promise<TemplateValues | null> {
  const variables = await extractTemplateVariables(text);
  if (variables.length === 0) {
    return EMPTY_TEMPLATE_VALUES;
  }

  return useTemplateVariablesStore.getState().requestVariables(variables);
}
