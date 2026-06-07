import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { extractTemplateVariables } from "../api";
import { useTemplateVariablesStore } from "../store";

export type TemplateValues = Record<string, string>;

export const EMPTY_TEMPLATE_VALUES: TemplateValues = {};

/**
 * Resolve template values for raw text. Returns null when user cancels.
 */
export async function resolveTemplateValuesForText(text: string): Promise<TemplateValues | null> {
  const variables = await extractTemplateVariables(text);
  if (variables.length === 0) {
    return EMPTY_TEMPLATE_VALUES;
  }

  return useTemplateVariablesStore.getState().requestVariables(variables);
}

/**
 * Resolve template values for a content item. Non-text content never requires values.
 */
export async function resolveTemplateValuesForContent(
  content: Content | null | undefined,
): Promise<TemplateValues | null> {
  if (!content || content.content_type !== CONTENT_TYPE.TEXT || !content.text_value) {
    return EMPTY_TEMPLATE_VALUES;
  }
  return resolveTemplateValuesForText(content.text_value);
}
