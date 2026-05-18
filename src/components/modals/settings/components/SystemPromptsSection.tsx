import React from "react";
import type { AiEngineConfig, AiFunctionType } from "../../../../types";
import { getDefaultAiSystemPrompt, getEffectiveAiSystemPrompt } from "../../../../types";
import { useI18n } from "../../../../i18n";
import { hasCustomSystemPrompt } from "../utils";
import { STYLES } from "../constants";

/**
 * 系统提示配置区组件属性接口
 */
export interface SystemPromptsSectionProps {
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
 * 获取系统提示配置区段列表
 * @param t 国际化翻译函数
 * @returns 系统提示配置区段列表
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
 * 系统提示配置区组件
 * 负责管理内置AI函数的系统提示配置
 */
export const SystemPromptsSection: React.FC<SystemPromptsSectionProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();

  /**
   * 更新配置的辅助函数
   */
  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  /**
   * 重置系统提示为默认值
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
   * 更新系统提示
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
                <p className="text-xs text-foreground">{title}</p>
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

export default SystemPromptsSection;
