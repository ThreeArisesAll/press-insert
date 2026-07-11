import React, { useMemo } from "react";
import type { AiEngineConfig, CustomAiFunctionConfig } from "../../../../types";
import { useI18n } from "../../../../i18n";
import {
  createCustomActionDraft,
  generateCustomActionDefaultName,
  updateCustomActionById,
  normalizeVariableDefaults,
  extractTemplateVariables,
  normalizeCustomActionAuthoringState,
  pruneVariableDefaultsToTemplate,
  getCustomActionRuntimeVariables,
  DEFAULT_CUSTOM_FUNCTION_DESCRIPTION,
  DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT,
  DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE,
  buildProviderOptions,
  isAiConfigReady,
} from "../utils";
import { STYLES } from "../constants";
import { ModalButton } from "../../common/ModalTemplate";
import { Select } from "../../../ui/Select";

export interface CustomAiActionsProps {
  config: AiEngineConfig;

  onConfigChange: (config: AiEngineConfig) => void;
}

function normalizeUpdatedCustomAction(customAction: CustomAiFunctionConfig): CustomAiFunctionConfig {
  return normalizeCustomActionAuthoringState({
    ...customAction,
    variable_defaults: pruneVariableDefaultsToTemplate(
      customAction.variable_defaults,
      getCustomActionRuntimeVariables(customAction),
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

    const duplicateMessage = t("customAction.duplicateName");
    for (const ids of nameCounts.values()) {
      if (ids.length > 1) {
        for (const id of ids) {
          errors[id] = duplicateMessage;
        }
      }
    }

    return errors;
  };

  const handleAddCustomAction = () => {
    if (addingRef.current) return;
    addingRef.current = true;
    updateConfig((prev) => ({
      ...prev,
      custom_functions: [...(prev.custom_functions ?? []), createCustomActionDraft(null)],
    }));
    addingRef.current = false;
  };

  const handleDeleteCustomAction = (functionId: string) => {
    updateConfig((prev) => ({
      ...prev,
      custom_functions: (prev.custom_functions ?? []).filter((customAction) => customAction.id !== functionId),
    }));
    setNameErrors((prev) => {
      const { [functionId]: _, ...rest } = prev;
      return rest;
    });
  };

  const handleCustomActionFieldChange = <K extends keyof CustomAiFunctionConfig>(
    functionId: string,
    key: K,
    value: CustomAiFunctionConfig[K],
  ) => {
    updateConfig((prev) => {
      const nextFunctions = updateCustomActionById(prev.custom_functions, functionId, (customAction) => {
        const nextCustomAction = { ...customAction, [key]: value };

        if (key === "system_prompt_template" || key === "user_prompt_template") {
          return normalizeUpdatedCustomAction(nextCustomAction);
        }

        return normalizeCustomActionAuthoringState(nextCustomAction);
      });

      if (key === "name") {
        setNameErrors(computeNameErrors(nextFunctions ?? []));
      }

      return { ...prev, custom_functions: nextFunctions };
    });
  };

  const handleCustomActionVariableDefaultChange = (functionId: string, variableName: string, value: string) => {
    updateConfig((prev) => ({
      ...prev,
      custom_functions: updateCustomActionById(prev.custom_functions, functionId, (customAction) => {
        const currentDefaults = normalizeVariableDefaults(customAction.variable_defaults);
        if (value.trim()) {
          currentDefaults[variableName] = value;
        } else {
          delete currentDefaults[variableName];
        }

        return { ...customAction, variable_defaults: currentDefaults };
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
          className="!text-xs"
          onClick={handleAddCustomAction}
        >
          {t("settings.addCustomAction")}
        </ModalButton>
      </div>

      {customAiActions.length === 0 ?
        <div className={`${STYLES.aiCardInner} text-xs text-foreground-variant`}>{t("settings.noCustomAiActions")}</div>
      : customAiActions.map((customAction) => {
          // Extract template variables
          const systemTemplateVariables = extractTemplateVariables(customAction.system_prompt_template);
          const userTemplateVariables = extractTemplateVariables(customAction.user_prompt_template);
          const allTemplateVariables = Array.from(new Set([...systemTemplateVariables, ...userTemplateVariables]));
          const defaults = normalizeVariableDefaults(customAction.variable_defaults);
          const runtimeVariableNames = allTemplateVariables.filter((variable) => variable !== "input");
          const resolvedVariableNames = runtimeVariableNames.filter((variable) => defaults[variable]?.trim());
          const unresolvedVariableNames = runtimeVariableNames.filter((variable) => !defaults[variable]?.trim());
          const hasInputPlaceholder = userTemplateVariables.includes("input");

          return (
            <div key={customAction.id} className={`${STYLES.aiCardInner} space-y-2`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-foreground mb-1">
                    {customAction.name || t("customAction.untitledFunction")}
                  </p>
                  <p className={STYLES.aiSubtitle}>{customAction.description || t("customAction.noDescription")}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className={STYLES.aiInlineButton}
                    onClick={() => handleCustomActionFieldChange(customAction.id, "enabled", !customAction.enabled)}
                    disabled={!hasInputPlaceholder}
                    aria-label={customAction.enabled ? t("settings.disabled") : t("settings.enabled")}
                  >
                    {customAction.enabled ? t("settings.enabled").toUpperCase() : t("settings.disabled").toUpperCase()}
                  </button>
                  <button
                    type="button"
                    className={STYLES.aiDangerButton}
                    onClick={() => handleDeleteCustomAction(customAction.id)}
                    aria-label={t("common.delete")}
                  >
                    {t("common.delete").toUpperCase()}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <div className="space-y-2">
                  <p className="text-sm text-foreground">{t("customAction.name")}</p>
                  <input
                    className={STYLES.aiInput}
                    value={customAction.name}
                    onChange={(event) => handleCustomActionFieldChange(customAction.id, "name", event.target.value)}
                    onBlur={() => {
                      if (!customAction.name) {
                        handleCustomActionFieldChange(customAction.id, "name", generateCustomActionDefaultName());
                      }
                    }}
                    placeholder={t("customAction.namePlaceholder")}
                  />
                  {nameErrors[customAction.id] && (
                    <div className="bg-secondary p-3 rounded-sm">
                      <p className="text-xs !text-background">{nameErrors[customAction.id]}</p>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-foreground">{t("customAction.description")}</p>
                  <input
                    className={STYLES.aiInput}
                    value={customAction.description}
                    onChange={(event) =>
                      handleCustomActionFieldChange(customAction.id, "description", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_DESCRIPTION}
                  />
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-foreground">{t("customAction.provider")}</p>
                  <Select
                    value={customAction.provider_instance_id}
                    onChange={(value) => {
                      const nextValue = String(value) === "__none__" ? null : String(value);
                      handleCustomActionFieldChange(customAction.id, "provider_instance_id", nextValue);
                    }}
                    options={providerOptions}
                    placeholder={
                      isConfigReady ? t("settings.selectProviderPlaceholder") : t("settings.noProviderPlaceholder")
                    }
                    disabled={!isConfigReady}
                    triggerClassName={STYLES.aiSelect}
                  />
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-foreground">{t("customAction.systemPrompt")}</p>
                  <textarea
                    className={STYLES.aiTextarea}
                    value={customAction.system_prompt_template}
                    onChange={(event) =>
                      handleCustomActionFieldChange(customAction.id, "system_prompt_template", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_SYSTEM_PROMPT}
                  />
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-foreground">{t("customAction.userPromptTemplate")}</p>
                  <textarea
                    className={STYLES.aiTextarea}
                    value={customAction.user_prompt_template}
                    onChange={(event) =>
                      handleCustomActionFieldChange(customAction.id, "user_prompt_template", event.target.value)
                    }
                    placeholder={DEFAULT_CUSTOM_FUNCTION_USER_PROMPT_TEMPLATE}
                  />
                  <p className={STYLES.aiSubtitle}>
                    {t("customAction.inputHintPrefix")}
                    <code>{"{{input}}"}</code>
                    {t("customAction.inputHintSuffix")}
                  </p>
                  {!hasInputPlaceholder && (
                    <div className="bg-secondary p-3 rounded-sm space-y-2">
                      <p className="text-xs !text-background">{t("customAction.noInputRef")}</p>
                      <p className="text-xs !text-background">{t("customAction.disabledUntilInputRef")}</p>
                    </div>
                  )}
                </div>

                <div className={`${STYLES.aiCardInner} !bg-surface space-y-2`}>
                  <p className={`${STYLES.aiSubtitle} !text-foreground`}>
                    - {t("customAction.detectedVariables")}{" "}
                    {allTemplateVariables.length > 0 ? allTemplateVariables.join(", ") : t("common.none")}
                  </p>
                  <p className={`${STYLES.aiSubtitle} !text-foreground`}>
                    - {t("customAction.runtimeInputRequired")}{" "}
                    {unresolvedVariableNames.length > 0 ? unresolvedVariableNames.join(", ") : t("common.none")}
                  </p>
                  <p className={`${STYLES.aiSubtitle} !text-foreground`}>
                    - {t("customAction.resolvedByDefaults")}{" "}
                    {resolvedVariableNames.length > 0 ? resolvedVariableNames.join(", ") : t("common.none")}
                  </p>
                </div>

                {runtimeVariableNames.length > 0 && (
                  <div className={`${STYLES.aiCardInner} !bg-surface space-y-2`}>
                    <p className="text-sm text-foreground">{t("customAction.variableDefaults")}</p>
                    {runtimeVariableNames.map((variableName) => (
                      <div key={`${customAction.id}-${variableName}`} className="p-4 bg-surface-variant space-y-2">
                        <p className="text-xs text-foreground-variant">{variableName}</p>
                        <input
                          className={STYLES.aiInput}
                          value={defaults[variableName] ?? ""}
                          onChange={(event) =>
                            handleCustomActionVariableDefaultChange(customAction.id, variableName, event.target.value)
                          }
                          placeholder={t("customAction.defaultForVariable", { name: variableName })}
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
