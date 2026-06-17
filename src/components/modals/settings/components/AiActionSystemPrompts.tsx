import React from "react";
import type { AiEngineConfig, AiFunctionType } from "../../../../types";
import { getDefaultAiSystemPrompt, getEffectiveAiSystemPrompt } from "../../../../types";
import { useI18n } from "../../../../i18n";
import { hasCustomSystemPrompt } from "../utils";
import { STYLES } from "../constants";

/**
 * System prompts configuration section component props interface
 */
export interface AiActionSystemPromptsProps {
  /**
   * Current AI engine configuration
   */
  config: AiEngineConfig;

  /**
   * Configuration update callback
   */
  onConfigChange: (config: AiEngineConfig) => void;
}

/**
 * Get system prompt configuration section list
 * @param t Internationalization translation function
 * @returns System prompt configuration section list
 */
function getAiSystemPromptSection(
  t: (key: string, params?: Record<string, string | number>) => string,
): Array<{ functionType: AiFunctionType; title: string; description: string }> {
  return [
    {
      functionType: "translation",
      title: t("settingsPrompts.translation"),
      description: t("settingsPrompts.translationDesc"),
    },
    {
      functionType: "writing_improve",
      title: t("settingsPrompts.improveWriting"),
      description: t("settingsPrompts.improveWritingDesc"),
    },
    {
      functionType: "prompt_optimize",
      title: t("settingsPrompts.optimizePrompt"),
      description: t("settingsPrompts.optimizePromptDesc"),
    },
    {
      functionType: "tiktok_script",
      title: t("settingsPrompts.tikTokScript"),
      description: t("settingsPrompts.tikTokScriptDesc"),
    },
    { functionType: "x_post", title: t("settingsPrompts.xPost"), description: t("settingsPrompts.xPostDesc") },
  ];
}

/**
 * System prompts configuration section component
 * Responsible for managing system prompt configuration for built-in AI functions
 */
export const AiActionSystemPrompts: React.FC<AiActionSystemPromptsProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();

  /**
   * Helper function to update configuration
   */
  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  /**
   * Reset system prompt to default value
   */
  const handleRestoreDefault = (functionType: AiFunctionType) => {
    updateConfig((prev) => ({
      ...prev,
      function_params: {
        ...prev.function_params,
        [functionType]: { ...prev.function_params[functionType], system_prompt_override: null },
      },
    }));
  };

  /**
   * Update system prompt
   */
  const handleSystemPromptChange = (functionType: AiFunctionType, value: string) => {
    const normalizedOverride = value.trim().length === 0 ? null : value;
    updateConfig((prev) => ({
      ...prev,
      function_params: {
        ...prev.function_params,
        [functionType]: { ...prev.function_params[functionType], system_prompt_override: normalizedOverride },
      },
    }));
  };

  return (
    <div className={`${STYLES.aiCard} grid grid-cols-1 gap-4`}>
      <p className="text-sm font-semibold text-foreground">{t("settings.systemPrompts")}</p>
      {getAiSystemPromptSection(t).map(({ functionType, title, description }) => {
        const functionParams = config.function_params[functionType];
        const overrideValue = functionParams.system_prompt_override;
        const isCustom = hasCustomSystemPrompt(overrideValue);
        const effectivePrompt = getEffectiveAiSystemPrompt(functionType, config.function_params);
        const defaultPrompt = getDefaultAiSystemPrompt(functionType, config.function_params);

        return (
          <div key={functionType} className="space-y-2 rounded-md bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-sm text-foreground">{title}</p>
                <p className={STYLES.aiSubtitle}>{description}</p>
              </div>
              <button
                type="button"
                className={STYLES.aiInlineButton}
                onClick={() => handleRestoreDefault(functionType)}
                disabled={!isCustom}
              >
                {t("settings.restoreDefault")}
              </button>
            </div>
            <textarea
              aria-label={`${title} system prompt`}
              className={`${STYLES.aiTextarea} scrollbar-hide`}
              value={effectivePrompt}
              onChange={(event) => handleSystemPromptChange(functionType, event.target.value)}
              placeholder={defaultPrompt}
            />
          </div>
        );
      })}
    </div>
  );
};

export default AiActionSystemPrompts;
