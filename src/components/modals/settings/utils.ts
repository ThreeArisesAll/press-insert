import type { AiEngineConfig, AiFunctionType, AiProviderConfig, CustomAiFunctionConfig } from "../../../types";

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** Empty → null, NaN → ignore (no callback), valid → clamp(min, max). */
export function onNullableIntChange(
  raw: string,
  min: number,
  max: number,
  onSave: (value: number | null) => void,
): void {
  const trimmed = raw.trim();
  if (trimmed === "") {
    onSave(null);
    return;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed)) return;
  onSave(clamp(parsed, min, max));
}

export const sanitizeNumberInput = (raw: string, min: number, max: number, isInteger = true): number => {
  if (raw.trim() === "") return clamp(0, min, max);
  const parsed = isInteger ? Number.parseInt(raw, 10) : Number.parseFloat(raw);
  if (Number.isNaN(parsed)) return clamp(0, min, max);
  return clamp(parsed, min, max);
};

export function buildProviderOptions(
  providers: AiProviderConfig[],
  notConfiguredLabel: string,
): Array<{ value: string; label: string }> {
  return [
    { value: "__none__", label: notConfiguredLabel },
    ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
  ];
}

export function isAiConfigReady(config: AiEngineConfig): boolean {
  return config.providers.length > 0;
}

export const BUILTIN_AI_FUNCTION_TYPES: AiFunctionType[] = [
  "translation",
  "writing_improve",
  "prompt_optimize",
  "tiktok_script",
  "x_post",
];

export const generateCustomActionDefaultName = (): string => `Custom Action - ${crypto.randomUUID()}`;

export const generateProviderDefaultName = (): string => `Provider - ${crypto.randomUUID()}`;

export const DEFAULT_CUSTOM_FUNCTION_DESCRIPTION =
  "Rewrite the current content with clearer wording while preserving meaning.";

export const DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT =
  "You are a rewriting assistant. Improve clarity, flow, and readability while preserving intent, facts, and important constraints.";

export const DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE =
  "Rewrite the following text while keeping its original meaning:\n\n{{input}}";

const CUSTOM_TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

export function createProviderDraft(): AiProviderConfig {
  const now = Date.now();
  return {
    id: `provider-${now}`,
    name: generateProviderDefaultName(),
    provider_type: "openai",
    api_base_url: "https://api.openai.com/v1",
    api_key: "",
    model: "gpt-5.5",
    max_tokens: 12800,
    temperature: 0.7,
    timeout_ms: 30000,
  };
}

export function createCustomActionDraft(providerInstanceId: string | null): CustomAiFunctionConfig {
  const now = Date.now();
  return {
    id: `custom-fn-${now}`,
    name: generateCustomActionDefaultName(),
    description: DEFAULT_CUSTOM_FUNCTION_DESCRIPTION,
    enabled: true,
    provider_instance_id: providerInstanceId,
    system_prompt_template: DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT,
    user_prompt_template: DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE,
    variable_defaults: {},
  };
}

export function parseLanguageList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function unbindProviderFromBuiltins(
  bindings: AiEngineConfig["bindings"],
  providerId: string,
): AiEngineConfig["bindings"] {
  return BUILTIN_AI_FUNCTION_TYPES.reduce<AiEngineConfig["bindings"]>(
    (nextBindings, functionType) => ({
      ...nextBindings,
      [functionType]: {
        instance_id:
          nextBindings[functionType].instance_id === providerId ? null : nextBindings[functionType].instance_id,
      },
    }),
    bindings,
  );
}

export function getValidationMessageClass(message: string): string {
  if (message.toLowerCase().includes("successful")) {
    return "text-emerald-500";
  }
  return "text-destructive";
}

export function hasCustomSystemPrompt(value: string | null): boolean {
  return Boolean(value?.trim());
}

export function extractTemplateVariables(template: string): string[] {
  return [...new Set([...template.matchAll(CUSTOM_TEMPLATE_VARIABLE_PATTERN)].map((m) => m[1]))];
}

export function normalizeVariableDefaults(
  defaults: CustomAiFunctionConfig["variable_defaults"],
): Record<string, string> {
  if (!defaults || typeof defaults !== "object") {
    return {};
  }

  return Object.entries(defaults).reduce<Record<string, string>>((accumulator, [key, value]) => {
    if (!key.trim()) {
      return accumulator;
    }
    accumulator[key] = typeof value === "string" ? value : String(value ?? "");
    return accumulator;
  }, {});
}

/** Gets runtime variables for custom function (excluding input). */
export function getCustomActionRuntimeVariables(
  customAction: Pick<CustomAiFunctionConfig, "system_prompt_template" | "user_prompt_template">,
): string[] {
  const systemTemplateVariables = extractTemplateVariables(customAction.system_prompt_template);
  const userTemplateVariables = extractTemplateVariables(customAction.user_prompt_template);

  return Array.from(new Set([...systemTemplateVariables, ...userTemplateVariables])).filter(
    (variable) => variable !== "input",
  );
}

/** If input placeholder is not included, disables the function. */
export function normalizeCustomActionAuthoringState(customAction: CustomAiFunctionConfig): CustomAiFunctionConfig {
  if (extractTemplateVariables(customAction.user_prompt_template).includes("input")) {
    return customAction;
  }
  return { ...customAction, enabled: false };
}

export function normalizeCustomAiActionsAuthoringState(
  customAiActions: CustomAiFunctionConfig[] | undefined,
): CustomAiFunctionConfig[] {
  return (customAiActions ?? []).map(normalizeCustomActionAuthoringState);
}

export function pruneVariableDefaultsToTemplate(
  defaults: CustomAiFunctionConfig["variable_defaults"],
  allowedVariables: string[],
): Record<string, string> {
  const normalizedDefaults = normalizeVariableDefaults(defaults);
  const allowed = new Set(allowedVariables);

  return Object.fromEntries(Object.entries(normalizedDefaults).filter(([key]) => allowed.has(key)));
}

export function updateProviderById(
  providers: AiProviderConfig[],
  providerId: string,
  updater: (provider: AiProviderConfig) => AiProviderConfig,
): AiProviderConfig[] {
  return providers.map((provider) => (provider.id === providerId ? updater(provider) : provider));
}

export function clearCustomActionProviderReferences(
  customAiActions: CustomAiFunctionConfig[] | undefined,
  providerId: string,
): CustomAiFunctionConfig[] {
  return (customAiActions ?? []).map((customAction) =>
    customAction.provider_instance_id === providerId ? { ...customAction, provider_instance_id: null } : customAction,
  );
}

export function updateCustomActionById(
  customAiActions: CustomAiFunctionConfig[] | undefined,
  functionId: string,
  updater: (customAction: CustomAiFunctionConfig) => CustomAiFunctionConfig,
): CustomAiFunctionConfig[] {
  return (customAiActions ?? []).map((customAction) =>
    customAction.id === functionId ? updater(customAction) : customAction,
  );
}

/** Names are compared case-insensitively after trimming whitespace. */
export function findDuplicateNameErrors<T>(
  items: T[],
  getName: (item: T) => string,
  getId: (item: T) => string,
  duplicateMessage: string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const nameCounts = new Map<string, string[]>();

  for (const item of items) {
    const trimmed = getName(item).trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const ids = nameCounts.get(key) ?? [];
    ids.push(getId(item));
    nameCounts.set(key, ids);
  }

  for (const ids of nameCounts.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        errors[id] = duplicateMessage;
      }
    }
  }

  return errors;
}
