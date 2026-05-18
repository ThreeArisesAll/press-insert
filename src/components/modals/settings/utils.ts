import type { AiEngineConfig, AiFunctionType, AiProviderConfig, CustomAiFunctionConfig } from "../../../types";

/**
 * 内置AI函数类型列表
 */
export const BUILTIN_AI_FUNCTION_TYPES: AiFunctionType[] = [
  "translation",
  "writing_improve",
  "prompt_optimize",
  "tiktok_script",
  "x_post",
];

/**
 * 默认自定义函数名称前缀
 */
export const DEFAULT_CUSTOM_FUNCTION_NAME_PREFIX = "Rewrite Assistant";

/**
 * 默认自定义函数描述
 */
export const DEFAULT_CUSTOM_FUNCTION_DESCRIPTION =
  "Rewrite the current content with clearer wording while preserving meaning.";

/**
 * 默认自定义函数系统提示
 */
export const DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT =
  "You are a rewriting assistant. Improve clarity, flow, and readability while preserving intent, facts, and important constraints.";

/**
 * 默认自定义函数用户提示模板
 */
export const DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE =
  "Rewrite the following text while keeping its original meaning:\n\n{{input}}";

/**
 * 自定义模板变量匹配模式
 */
export const CUSTOM_TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

/**
 * 创建新的Provider配置草稿
 * @returns 新创建的Provider配置
 */
export function createProviderDraft(): AiProviderConfig {
  const now = Date.now();
  return {
    id: `provider-${now}`,
    name: `Provider ${new Date(now).toLocaleTimeString()}`,
    provider_type: "openai",
    api_base_url: "https://api.openai.com/v1",
    api_key: "",
    model: "gpt-5.4",
    max_tokens: 12800,
    temperature: 0.7,
    timeout_ms: 30000,
  };
}

/**
 * 创建新的自定义函数配置草稿
 * @param providerInstanceId 关联的Provider实例ID
 * @returns 新创建的自定义函数配置
 */
export function createCustomFunctionDraft(providerInstanceId: string | null): CustomAiFunctionConfig {
  const now = Date.now();
  return {
    id: `custom-fn-${now}`,
    name: `${DEFAULT_CUSTOM_FUNCTION_NAME_PREFIX} ${new Date(now).toLocaleTimeString()}`,
    description: DEFAULT_CUSTOM_FUNCTION_DESCRIPTION,
    enabled: true,
    provider_instance_id: providerInstanceId,
    system_prompt_template: DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT,
    user_prompt_template: DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE,
    variable_defaults: {},
  };
}

/**
 * 解析语言列表字符串
 * @param raw 原始字符串，语言以逗号分隔
 * @returns 解析后的语言数组
 */
export function parseLanguageList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/**
 * 将未绑定的内置函数绑定到指定Provider
 * @param bindings 当前的绑定配置
 * @param providerId Provider ID
 * @returns 更新后的绑定配置
 */
export function bindUnboundBuiltinsToProvider(
  bindings: AiEngineConfig["bindings"],
  providerId: string,
): AiEngineConfig["bindings"] {
  return BUILTIN_AI_FUNCTION_TYPES.reduce<AiEngineConfig["bindings"]>((nextBindings, functionType) => {
    if (nextBindings[functionType].instance_id) {
      return nextBindings;
    }
    return { ...nextBindings, [functionType]: { instance_id: providerId } };
  }, bindings);
}

/**
 * 从内置函数解绑指定Provider
 * @param bindings 当前的绑定配置
 * @param providerId Provider ID
 * @returns 更新后的绑定配置
 */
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

/**
 * 获取验证消息的样式类名
 * @param message 验证消息
 * @returns 样式类名
 */
export function getValidationMessageClass(message: string): string {
  if (message.toLowerCase().includes("successful")) {
    return "text-emerald-500";
  }
  return "text-destructive";
}

/**
 * 判断是否有自定义系统提示
 * @param value 提示值
 * @returns 是否有自定义提示
 */
export function hasCustomSystemPrompt(value: string | null): boolean {
  return Boolean(value?.trim());
}

/**
 * 从模板中提取变量名
 * @param template 模板字符串
 * @returns 变量名数组
 */
export function extractTemplateVariables(template: string): string[] {
  const seen = new Set<string>();
  const variables: string[] = [];
  const pattern = new RegExp(CUSTOM_TEMPLATE_VARIABLE_PATTERN.source, "g");
  let match = pattern.exec(template);

  while (match) {
    const variable = match[1];
    if (!seen.has(variable)) {
      seen.add(variable);
      variables.push(variable);
    }
    match = pattern.exec(template);
  }

  return variables;
}

/**
 * 标准化变量默认值
 * @param defaults 原始默认值对象
 * @returns 标准化后的默认值对象
 */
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

/**
 * 获取自定义函数的运行时变量（排除input）
 * @param customFunction 自定义函数配置
 * @returns 运行时变量名数组
 */
export function getCustomFunctionRuntimeVariables(
  customFunction: Pick<CustomAiFunctionConfig, "system_prompt_template" | "user_prompt_template">,
): string[] {
  const systemTemplateVariables = extractTemplateVariables(customFunction.system_prompt_template);
  const userTemplateVariables = extractTemplateVariables(customFunction.user_prompt_template);

  return Array.from(new Set([...systemTemplateVariables, ...userTemplateVariables])).filter(
    (variable) => variable !== "input",
  );
}

/**
 * 判断自定义函数是否包含input占位符
 * @param customFunction 自定义函数配置
 * @returns 是否包含input占位符
 */
export function customFunctionHasInputPlaceholder(
  customFunction: Pick<CustomAiFunctionConfig, "user_prompt_template">,
): boolean {
  return extractTemplateVariables(customFunction.user_prompt_template).includes("input");
}

/**
 * 标准化自定义函数的启用状态
 * 如果不包含input占位符，禁用该函数
 * @param customFunction 自定义函数配置
 * @returns 标准化后的配置
 */
export function normalizeCustomFunctionAuthoringState(customFunction: CustomAiFunctionConfig): CustomAiFunctionConfig {
  if (customFunctionHasInputPlaceholder(customFunction)) {
    return customFunction;
  }
  return { ...customFunction, enabled: false };
}

/**
 * 批量标准化自定义函数的启用状态
 * @param customFunctions 自定义函数配置列表
 * @returns 标准化后的配置列表
 */
export function normalizeCustomFunctionsAuthoringState(
  customFunctions: CustomAiFunctionConfig[] | undefined,
): CustomAiFunctionConfig[] {
  return (customFunctions ?? []).map(normalizeCustomFunctionAuthoringState);
}

/**
 * 根据模板允许的变量名修剪变量默认值
 * @param defaults 原始默认值
 * @param allowedVariables 允许的变量名列表
 * @returns 修剪后的默认值对象
 */
export function pruneVariableDefaultsToTemplate(
  defaults: CustomAiFunctionConfig["variable_defaults"],
  allowedVariables: string[],
): Record<string, string> {
  const normalizedDefaults = normalizeVariableDefaults(defaults);
  const allowed = new Set(allowedVariables);

  return Object.fromEntries(Object.entries(normalizedDefaults).filter(([key]) => allowed.has(key)));
}

/**
 * 根据ID更新Provider配置
 * @param providers Provider列表
 * @param providerId 要更新的Provider ID
 * @param updater 更新函数
 * @returns 更新后的Provider列表
 */
export function updateProviderById(
  providers: AiProviderConfig[],
  providerId: string,
  updater: (provider: AiProviderConfig) => AiProviderConfig,
): AiProviderConfig[] {
  return providers.map((provider) => (provider.id === providerId ? updater(provider) : provider));
}

/**
 * 清除自定义函数中对指定Provider的引用
 * @param customFunctions 自定义函数列表
 * @param providerId Provider ID
 * @returns 更新后的自定义函数列表
 */
export function clearCustomFunctionProviderReferences(
  customFunctions: CustomAiFunctionConfig[] | undefined,
  providerId: string,
): CustomAiFunctionConfig[] {
  return (customFunctions ?? []).map((customFunction) =>
    customFunction.provider_instance_id === providerId ?
      { ...customFunction, provider_instance_id: null }
    : customFunction,
  );
}

/**
 * 根据ID更新自定义函数配置
 * @param customFunctions 自定义函数列表
 * @param functionId 要更新的函数ID
 * @param updater 更新函数
 * @returns 更新后的自定义函数列表
 */
export function updateCustomFunctionById(
  customFunctions: CustomAiFunctionConfig[] | undefined,
  functionId: string,
  updater: (customFunction: CustomAiFunctionConfig) => CustomAiFunctionConfig,
): CustomAiFunctionConfig[] {
  return (customFunctions ?? []).map((customFunction) =>
    customFunction.id === functionId ? updater(customFunction) : customFunction,
  );
}
