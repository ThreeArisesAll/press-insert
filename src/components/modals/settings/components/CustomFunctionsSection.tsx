import React, { useMemo } from "react";
import type { AiEngineConfig, CustomAiFunctionConfig } from "../../../../types";
import { useI18n } from "../../../../i18n";
import {
  createCustomFunctionDraft,
  updateCustomFunctionById,
  normalizeVariableDefaults,
  extractTemplateVariables,
  normalizeCustomFunctionAuthoringState,
  pruneVariableDefaultsToTemplate,
  getCustomFunctionRuntimeVariables,
  DEFAULT_CUSTOM_FUNCTION_DESCRIPTION,
  DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT,
  DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE,
} from "../utils";
import { STYLES } from "../constants";
import { ModalButton } from "../../common/ModalTemplate";
import Select from "../../../ui/Select";

/**
 * 自定义函数配置区组件属性接口
 */
export interface CustomFunctionsSectionProps {
  /**
   * 当前AI引擎配置
   */
  config: AiEngineConfig;

  /**
   * 配置更新回调
   */
  onConfigChange: (config: AiEngineConfig) => void;
}

/**
 * 标准化更新后的自定义函数配置
 */
function normalizeUpdatedCustomFunction(customFunction: CustomAiFunctionConfig): CustomAiFunctionConfig {
  return normalizeCustomFunctionAuthoringState({
    ...customFunction,
    variable_defaults: pruneVariableDefaultsToTemplate(
      customFunction.variable_defaults,
      getCustomFunctionRuntimeVariables(customFunction),
    ),
  });
}

/**
 * 自定义函数配置区组件
 * 负责管理自定义AI函数的配置和编辑
 */
export const CustomFunctionsSection: React.FC<CustomFunctionsSectionProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();

  /**
   * 更新配置的辅助函数
   */
  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  /**
   * 是否有配置好的Provider
   */
  const isAiConfigReady = config.providers.length > 0;

  /**
   * Provider选项列表（用于下拉选择）
   */
  const providerOptions = useMemo(() => {
    return [
      { value: "__none__", label: t("settings.notConfigured") },
      ...config.providers.map((provider) => ({ value: provider.id, label: `${provider.name} (${provider.model})` })),
    ];
  }, [config.providers, t]);

  /**
   * 自定义函数列表
   */
  const customFunctions = config.custom_functions ?? [];

  /**
   * 添加新自定义函数
   */
  const handleAddCustomFunction = () => {
    const providerInstanceId = config.providers.length === 1 ? config.providers[0].id : null;
    updateConfig((prev) => ({
      ...prev,
      custom_functions: [...(prev.custom_functions ?? []), createCustomFunctionDraft(providerInstanceId)],
    }));
  };

  /**
   * 删除自定义函数
   */
  const handleDeleteCustomFunction = (functionId: string) => {
    updateConfig((prev) => ({
      ...prev,
      custom_functions: (prev.custom_functions ?? []).filter((customFunction) => customFunction.id !== functionId),
    }));
  };

  /**
   * 更新自定义函数字段
   */
  const handleCustomFunctionFieldChange = <K extends keyof CustomAiFunctionConfig>(
    functionId: string,
    key: K,
    value: CustomAiFunctionConfig[K],
  ) => {
    updateConfig((prev) => ({
      ...prev,
      custom_functions: updateCustomFunctionById(prev.custom_functions, functionId, (customFunction) => {
        const nextCustomFunction = { ...customFunction, [key]: value };

        if (key === "system_prompt_template" || key === "user_prompt_template") {
          return normalizeUpdatedCustomFunction(nextCustomFunction);
        }

        return normalizeCustomFunctionAuthoringState(nextCustomFunction);
      }),
    }));
  };

  /**
   * 更新自定义函数变量默认值
   */
  const handleCustomFunctionVariableDefaultChange = (functionId: string, variableName: string, value: string) => {
    updateConfig((prev) => ({
      ...prev,
      custom_functions: updateCustomFunctionById(prev.custom_functions, functionId, (customFunction) => {
        const currentDefaults = normalizeVariableDefaults(customFunction.variable_defaults);
        if (value.trim()) {
          currentDefaults[variableName] = value;
        } else {
          delete currentDefaults[variableName];
        }

        return { ...customFunction, variable_defaults: currentDefaults };
      }),
    }));
  };

  return (
    <div className={`${STYLES.aiCard} grid grid-cols-1 gap-4`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{t("settings.customFunctions")}</p>
        <ModalButton
          type="button"
          variant="secondary"
          fullWidth={false}
          className="px-3 py-2 text-xs !rounded-sm"
          onClick={handleAddCustomFunction}
        >
          {t("settings.addCustomFunction")}
        </ModalButton>
      </div>

      {customFunctions.length === 0 ?
        <div className="rounded-md bg-surface p-4 text-xs text-foreground-variant">
          {t("settings.noCustomFunctions")}
        </div>
      : customFunctions.map((customFunction) => {
          // 提取模板变量
          const systemTemplateVariables = extractTemplateVariables(customFunction.system_prompt_template);
          const userTemplateVariables = extractTemplateVariables(customFunction.user_prompt_template);
          const allTemplateVariables = Array.from(new Set([...systemTemplateVariables, ...userTemplateVariables]));
          const defaults = normalizeVariableDefaults(customFunction.variable_defaults);
          const runtimeVariableNames = allTemplateVariables.filter((variable) => variable !== "input");
          const resolvedVariableNames = runtimeVariableNames.filter((variable) => defaults[variable]?.trim());
          const unresolvedVariableNames = runtimeVariableNames.filter((variable) => !defaults[variable]?.trim());
          const hasInputPlaceholder = userTemplateVariables.includes("input");

          return (
            <div key={customFunction.id} className="space-y-2 rounded-md bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="text-xs text-foreground">
                    {customFunction.name || t("customFunction.untitledFunction")}
                  </p>
                  <p className={STYLES.aiSubtitle}>{customFunction.description || t("customFunction.noDescription")}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className={STYLES.aiInlineButton}
                    onClick={() =>
                      handleCustomFunctionFieldChange(customFunction.id, "enabled", !customFunction.enabled)
                    }
                    disabled={!hasInputPlaceholder}
                  >
                    {customFunction.enabled ?
                      t("settings.enabled").toUpperCase()
                    : t("settings.disabled").toUpperCase()}
                  </button>
                  <button
                    type="button"
                    className={STYLES.aiDangerButton}
                    onClick={() => handleDeleteCustomFunction(customFunction.id)}
                  >
                    {t("common.delete").toUpperCase()}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <div className="space-y-1">
                  <p className={STYLES.aiSubtitle}>{t("customFunction.name")}</p>
                  <input
                    className={STYLES.aiInput}
                    value={customFunction.name}
                    onChange={(event) => handleCustomFunctionFieldChange(customFunction.id, "name", event.target.value)}
                    placeholder="Summarize for Chat"
                  />
                </div>
                <div className="space-y-1">
                  <p className={STYLES.aiSubtitle}>{t("customFunction.description")}</p>
                  <input
                    className={STYLES.aiInput}
                    value={customFunction.description}
                    onChange={(event) =>
                      handleCustomFunctionFieldChange(customFunction.id, "description", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_DESCRIPTION}
                  />
                </div>
                <div className="space-y-1">
                  <p className={STYLES.aiSubtitle}>{t("customFunction.provider")}</p>
                  <Select
                    value={customFunction.provider_instance_id}
                    onChange={(value) => {
                      const nextValue = String(value) === "__none__" ? null : String(value);
                      handleCustomFunctionFieldChange(customFunction.id, "provider_instance_id", nextValue);
                    }}
                    options={providerOptions}
                    placeholder={
                      isAiConfigReady ? t("settings.selectProviderPlaceholder") : t("settings.noProviderPlaceholder")
                    }
                    disabled={!isAiConfigReady}
                    className={STYLES.aiSelect}
                    menuClassName="border border-border/20"
                  />
                </div>
                <div className="space-y-1">
                  <p className={STYLES.aiSubtitle}>{t("customFunction.systemPrompt")}</p>
                  <textarea
                    className={STYLES.aiTextarea}
                    value={customFunction.system_prompt_template}
                    onChange={(event) =>
                      handleCustomFunctionFieldChange(customFunction.id, "system_prompt_template", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT}
                  />
                </div>
                <div className="space-y-1">
                  <p className={STYLES.aiSubtitle}>{t("customFunction.userPromptTemplate")}</p>
                  <textarea
                    className={STYLES.aiTextarea}
                    value={customFunction.user_prompt_template}
                    onChange={(event) =>
                      handleCustomFunctionFieldChange(customFunction.id, "user_prompt_template", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE}
                  />
                  <p className={STYLES.aiSubtitle}>
                    {t("customFunction.inputHintPrefix")}
                    <code>{"{{input}}"}</code>
                    {t("customFunction.inputHintSuffix")}
                  </p>
                  {!hasInputPlaceholder && (
                    <div className="space-y-1 text-xs text-destructive">
                      <p>{t("customFunction.noInputRef")}</p>
                      <p>{t("customFunction.disabledUntilInputRef")}</p>
                    </div>
                  )}
                </div>

                <div className="space-y-2 rounded-md border border-border/20 p-3">
                  <p className="text-xs text-foreground">{t("customFunction.templateVariableChecks")}</p>
                  <p className={STYLES.aiSubtitle}>
                    {t("customFunction.detectedVariables")}{" "}
                    {allTemplateVariables.length > 0 ? allTemplateVariables.join(", ") : t("common.none")}
                  </p>
                  <p className={STYLES.aiSubtitle}>
                    {t("customFunction.runtimeInputRequired")}{" "}
                    {unresolvedVariableNames.length > 0 ? unresolvedVariableNames.join(", ") : t("common.none")}
                  </p>
                  <p className={STYLES.aiSubtitle}>
                    {t("customFunction.resolvedByDefaults")}{" "}
                    {resolvedVariableNames.length > 0 ? resolvedVariableNames.join(", ") : t("common.none")}
                  </p>
                </div>

                {runtimeVariableNames.length > 0 && (
                  <div className="space-y-2 rounded-md border border-border/20 p-3">
                    <p className="text-xs text-foreground">{t("customFunction.variableDefaults")}</p>
                    {runtimeVariableNames.map((variableName) => (
                      <div key={`${customFunction.id}-${variableName}`} className="space-y-1">
                        <p className={STYLES.aiSubtitle}>{variableName}</p>
                        <input
                          className={STYLES.aiInput}
                          value={defaults[variableName] ?? ""}
                          onChange={(event) =>
                            handleCustomFunctionVariableDefaultChange(
                              customFunction.id,
                              variableName,
                              event.target.value,
                            )
                          }
                          placeholder={t("customFunction.defaultForVariable", { name: variableName })}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })
      }
    </div>
  );
};

export default CustomFunctionsSection;
