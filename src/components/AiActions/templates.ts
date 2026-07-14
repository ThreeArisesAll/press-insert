import {
  extractTemplateVariables as extractTemplateVariablesApi,
  renderTemplateText as renderTemplateTextApi,
} from "../../api";
import { useTemplateVariablesStore } from "../../store/useTemplateVariablesStore";
import type { CustomAiFunctionConfig } from "../../types";
import { TEMPLATE_VARIABLE_PATTERN } from "./constants";

function extractTemplateVariablesFallback(template: string): string[] {
  return [...new Set([...template.matchAll(TEMPLATE_VARIABLE_PATTERN)].map((m) => m[1]))];
}

export async function extractTemplateVariablesSafe(template: string): Promise<string[]> {
  try {
    return await extractTemplateVariablesApi(template);
  } catch {}
  return extractTemplateVariablesFallback(template);
}

function renderTemplateTextFallback(template: string, values: Record<string, string>): string {
  const missing = new Set<string>();
  const rendered = template.replace(TEMPLATE_VARIABLE_PATTERN, (_token, variableName: string) => {
    if (!(variableName in values)) {
      missing.add(variableName);
      return "";
    }
    // ponytail: no trim — matches backend render_text which preserves whitespace (P2-1).
    return values[variableName] ?? "";
  });

  if (missing.size > 0) {
    throw new Error(`Missing template values for: ${Array.from(missing).join(", ")}`);
  }

  return rendered;
}

export async function renderTemplateTextSafe(template: string, values: Record<string, string>): Promise<string> {
  try {
    return await renderTemplateTextApi(template, values);
  } catch {}
  return renderTemplateTextFallback(template, values);
}

export async function resolveCustomPromptPayload(
  customAction: CustomAiFunctionConfig,
  sourceText: string,
): Promise<{ system_prompt: string; user_prompt: string } | null> {
  const systemTemplate = customAction.system_prompt_template.trim() || "You are a helpful assistant.";
  const userTemplate = customAction.user_prompt_template.trim();

  if (!userTemplate) {
    return { system_prompt: systemTemplate, user_prompt: "" };
  }

  const [systemVariables, userVariables] = await Promise.all([
    extractTemplateVariablesSafe(systemTemplate),
    extractTemplateVariablesSafe(userTemplate),
  ]);

  const allVariables = Array.from(new Set([...systemVariables, ...userVariables]));
  const requiredVariables = allVariables.filter((variable) => variable !== "input");
  const defaultVariables = Object.entries(customAction.variable_defaults ?? {}).reduce<Record<string, string>>(
    (accumulator, [key, value]) => {
      const normalizedKey = key.trim();
      const normalizedValue = value.trim();
      if (!normalizedKey || !normalizedValue || normalizedKey === "input") {
        return accumulator;
      }
      accumulator[normalizedKey] = normalizedValue;
      return accumulator;
    },
    {},
  );
  const values: Record<string, string> = { ...defaultVariables, input: sourceText };
  const missingVariables = requiredVariables.filter((variable) => !values[variable]?.trim());

  if (missingVariables.length > 0) {
    const provided = await useTemplateVariablesStore.getState().requestVariables(missingVariables);
    if (!provided) {
      return null;
    }
    Object.assign(values, provided);
  }

  const [systemPrompt, userPrompt] = await Promise.all([
    renderTemplateTextSafe(systemTemplate, values),
    renderTemplateTextSafe(userTemplate, values),
  ]);

  return { system_prompt: systemPrompt.trim(), user_prompt: userPrompt.trim() };
}

export async function customUserTemplateHasInputPlaceholder(customAction: CustomAiFunctionConfig): Promise<boolean> {
  const userVariables = await extractTemplateVariablesSafe(customAction.user_prompt_template.trim());
  return userVariables.includes("input");
}
