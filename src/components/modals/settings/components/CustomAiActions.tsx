import React, { useMemo } from "react";
import type { AiEngineConfig, CustomAiFunctionConfig } from "../../../../types";
import { useI18n } from "../../../../i18n";
import {
  createCustomFunctionDraft,
  generateCustomFunctionDefaultName,
  updateCustomFunctionById,
  normalizeVariableDefaults,
  extractTemplateVariables,
  normalizeCustomFunctionAuthoringState,
  pruneVariableDefaultsToTemplate,
  getCustomFunctionRuntimeVariables,
  DEFAULT_CUSTOM_FUNCTION_DESCRIPTION,
  DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT,
  DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE,
  buildProviderOptions,
  isAiConfigReady,
} from "../utils";
import { STYLES } from "../constants";
import { ModalButton } from "../../common/ModalTemplate";
import Select from "../../../ui/Select";

export interface CustomAiActionsProps {
  config: AiEngineConfig;

  onConfigChange: (config: AiEngineConfig) => void;
}

function normalizeUpdatedCustomFunction(customFunction: CustomAiFunctionConfig): CustomAiFunctionConfig {
  return normalizeCustomFunctionAuthoringState({
    ...customFunction,
    variable_defaults: pruneVariableDefaultsToTemplate(
      customFunction.variable_defaults,
      getCustomFunctionRuntimeVariables(customFunction),
    ),
  });
}

export const CustomAiActions: React.FC<CustomAiActionsProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();

  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  const isConfigReady = isAiConfigReady(config);

  const providerOptions = useMemo(() => {
    return buildProviderOptions(config.providers, t("settings.notConfigured"));
  }, [config.providers, t]);

  const customAiActions = config.custom_functions ?? [];

  const [nameErrors, setNameErrors] = React.useState<Record<string, string>>({});
  const addingRef = React.useRef(false);

  const computeNameErrors = (functions: CustomAiFunctionConfig[]): Record<string, string> => {
    const errors: Record<string, string> = {};
    const nameCounts = new Map<string, string[]>();

    for (const fn of functions) {
      const trimmed = fn.name.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const ids = nameCounts.get(key) ?? [];
      ids.push(fn.id);
      nameCounts.set(key, ids);
    }

    const duplicateMessage = t("customFunction.duplicateName");
    for (const ids of nameCounts.values()) {
      if (ids.length > 1) {
        for (const id of ids) {
          errors[id] = duplicateMessage;
        }
      }
    }

    return errors;
  };

  const handleAddCustomFunction = () => {
    if (addingRef.current) return;
    addingRef.current = true;
    updateConfig((prev) => ({
      ...prev,
      custom_functions: [...(prev.custom_functions ?? []), createCustomFunctionDraft(null)],
    }));
    addingRef.current = false;
  };

  const handleDeleteCustomFunction = (functionId: string) => {
    updateConfig((prev) => ({
      ...prev,
      custom_functions: (prev.custom_functions ?? []).filter((customFunction) => customFunction.id !== functionId),
    }));
    setNameErrors((prev) => {
      const { [functionId]: _, ...rest } = prev;
      return rest;
    });
  };

  const handleCustomFunctionFieldChange = <K extends keyof CustomAiFunctionConfig>(
    functionId: string,
    key: K,
    value: CustomAiFunctionConfig[K],
  ) => {
    updateConfig((prev) => {
      const nextFunctions = updateCustomFunctionById(prev.custom_functions, functionId, (customFunction) => {
        const nextCustomFunction = { ...customFunction, [key]: value };

        if (key === "system_prompt_template" || key === "user_prompt_template") {
          return normalizeUpdatedCustomFunction(nextCustomFunction);
        }

        return normalizeCustomFunctionAuthoringState(nextCustomFunction);
      });

      if (key === "name") {
        setNameErrors(computeNameErrors(nextFunctions ?? []));
      }

      return { ...prev, custom_functions: nextFunctions };
    });
  };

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
        <p className="text-sm font-semibold text-foreground">{t("settings.customAiActions")}</p>
        <ModalButton
          type="button"
          variant="secondary"
          fullWidth={false}
          className="!px-3 !py-2 !text-xs"
          onClick={handleAddCustomFunction}
        >
          {t("settings.addCustomFunction")}
        </ModalButton>
      </div>

      {customAiActions.length === 0 ?
        <div className={`${STYLES.aiCardInner} text-xs text-foreground-variant`}>{t("settings.noCustomAiActions")}</div>
      : customAiActions.map((customFunction) => {
          // Extract template variables
          const systemTemplateVariables = extractTemplateVariables(customFunction.system_prompt_template);
          const userTemplateVariables = extractTemplateVariables(customFunction.user_prompt_template);
          const allTemplateVariables = Array.from(new Set([...systemTemplateVariables, ...userTemplateVariables]));
          const defaults = normalizeVariableDefaults(customFunction.variable_defaults);
          const runtimeVariableNames = allTemplateVariables.filter((variable) => variable !== "input");
          const resolvedVariableNames = runtimeVariableNames.filter((variable) => defaults[variable]?.trim());
          const unresolvedVariableNames = runtimeVariableNames.filter((variable) => !defaults[variable]?.trim());
          const hasInputPlaceholder = userTemplateVariables.includes("input");

          return (
            <div key={customFunction.id} className={`${STYLES.aiCardInner} space-y-4`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-foreground">
                    {customFunction.name || t("customFunction.untitledFunction")}
                  </p>
                  <p className={STYLES.aiSubtitle}>{customFunction.description || t("customFunction.noDescription")}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className={STYLES.aiInlineButton}
                    onClick={() =>
                      handleCustomFunctionFieldChange(customFunction.id, "enabled", !customFunction.enabled)
                    }
                    disabled={!hasInputPlaceholder}
                    aria-label={customFunction.enabled ? t("settings.disabled") : t("settings.enabled")}
                  >
                    {customFunction.enabled ?
                      t("settings.enabled").toUpperCase()
                    : t("settings.disabled").toUpperCase()}
                  </button>
                  <button
                    type="button"
                    className={STYLES.aiDangerButton}
                    onClick={() => handleDeleteCustomFunction(customFunction.id)}
                    aria-label={t("common.delete")}
                  >
                    {t("common.delete").toUpperCase()}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <div className="space-y-4">
                  <p className="text-sm text-foreground">{t("customFunction.name")}</p>
                  <input
                    className={STYLES.aiInput}
                    value={customFunction.name}
                    onChange={(event) => handleCustomFunctionFieldChange(customFunction.id, "name", event.target.value)}
                    onBlur={() => {
                      if (!customFunction.name) {
                        handleCustomFunctionFieldChange(customFunction.id, "name", generateCustomFunctionDefaultName());
                      }
                    }}
                    placeholder={t("customFunction.namePlaceholder")}
                  />
                  {nameErrors[customFunction.id] && (
                    <div className="bg-secondary p-4 rounded-sm">
                      <p className="text-xs !text-background">{nameErrors[customFunction.id]}</p>
                    </div>
                  )}
                </div>
                <div className="space-y-4">
                  <p className="text-sm text-foreground">{t("customFunction.description")}</p>
                  <input
                    className={STYLES.aiInput}
                    value={customFunction.description}
                    onChange={(event) =>
                      handleCustomFunctionFieldChange(customFunction.id, "description", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_DESCRIPTION}
                  />
                </div>
                <div className="space-y-4">
                  <p className="text-sm text-foreground">{t("customFunction.provider")}</p>
                  <Select
                    value={customFunction.provider_instance_id}
                    onChange={(value) => {
                      const nextValue = String(value) === "__none__" ? null : String(value);
                      handleCustomFunctionFieldChange(customFunction.id, "provider_instance_id", nextValue);
                    }}
                    options={providerOptions}
                    placeholder={
                      isConfigReady ? t("settings.selectProviderPlaceholder") : t("settings.noProviderPlaceholder")
                    }
                    disabled={!isConfigReady}
                    className={STYLES.aiSelect}
                    menuClassName="border border-border/20"
                  />
                </div>
                <div className="space-y-4">
                  <p className="text-sm text-foreground">{t("customFunction.systemPrompt")}</p>
                  <textarea
                    className={STYLES.aiTextarea}
                    value={customFunction.system_prompt_template}
                    onChange={(event) =>
                      handleCustomFunctionFieldChange(customFunction.id, "system_prompt_template", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT}
                  />
                </div>
                <div className="space-y-4">
                  <p className="text-sm text-foreground">{t("customFunction.userPromptTemplate")}</p>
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
                    <div className="bg-secondary p-4 rounded-sm space-y-2">
                      <p className="text-xs !text-background">{t("customFunction.noInputRef")}</p>
                      <p className="text-xs !text-background">{t("customFunction.disabledUntilInputRef")}</p>
                    </div>
                  )}
                </div>

                <div className={`${STYLES.aiCardInner} !bg-surface space-y-2`}>
                  <p className="text-sm text-foreground mb-4">{t("customFunction.templateVariableChecks")}</p>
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
                  <div className={`${STYLES.aiCardInner} !bg-surface space-y-2`}>
                    <p className="text-sm text-foreground mb-4">{t("customFunction.variableDefaults")}</p>
                    {runtimeVariableNames.map((variableName) => (
                      <div key={`${customFunction.id}-${variableName}`} className="space-y-4">
                        <p className="text-xs text-foreground-variant">{variableName}</p>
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

export default CustomAiActions;
