import { extractTemplateVariables, type TemplateValues } from "../api";
import { useTemplateVariablesStore } from "../store";

export type { TemplateValues };

export const EMPTY_TEMPLATE_VALUES: TemplateValues = {};

export async function resolveTemplateValuesForTexts(texts: string[]): Promise<TemplateValues | null> {
  // Extract per text, not from the joined insert preview: the backend renders
  // each source part on its own, so joining them could pair an unclosed "{{"
  // in one item with "{{name}}" in the next and hide a real variable.
  const extracted = await Promise.all(texts.map((text) => extractTemplateVariables(text)));
  const variables: string[] = [];
  const seen = new Set<string>();
  for (const group of extracted) {
    for (const variable of group) {
      if (seen.has(variable)) {
        continue;
      }
      seen.add(variable);
      variables.push(variable);
    }
  }

  if (variables.length === 0) {
    return EMPTY_TEMPLATE_VALUES;
  }

  return useTemplateVariablesStore.getState().requestVariables(variables);
}
