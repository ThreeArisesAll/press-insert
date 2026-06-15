import React, { useState, useEffect } from "react";
import type { AiEngineConfig } from "../../../../types";
import { useI18n } from "../../../../i18n";
import { parseLanguageList } from "../utils";
import {
  STYLES,
  WRITING_TONE_OPTIONS,
  PROMPT_OUTPUT_OPTIONS,
  TIKTOK_SCRIPT_DURATION_OPTIONS,
  TIKTOK_SCRIPT_TONE_OPTIONS,
  X_POST_TONE_OPTIONS,
  X_POST_MAX_LENGTH_OPTIONS,
} from "../constants";
import SegmentedControl from "./SegmentedControl";

/**
 * Props interface for the AI parameters configuration section component.
 */
export interface AiParamsSectionProps {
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
 * AI parameters configuration section component
 * Responsible for managing various parameter configurations for AI functions
 */
export const AiParamsSection: React.FC<AiParamsSectionProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();

  const tl = <T extends string>(options: Array<{ value: T; label: string }>) =>
    options.map((o) => ({ ...o, label: t(o.label) }));

  /**
   * Helper function to update configuration
   */
  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  /**
   * Translation priority input (local state, allows free input)
   */
  const [translationPriorityInput, setTranslationPriorityInput] = useState(
    config.function_params.translation.target_languages_priority.join(", "),
  );

  /**
   * Sync input state when configuration changes
   */
  useEffect(() => {
    setTranslationPriorityInput(config.function_params.translation.target_languages_priority.join(", "));
  }, [config.function_params.translation.target_languages_priority]);

  /**
   * Update translation language priority
   */
  const handleTranslationPriorityChange = () => {
    updateConfig((prev) => ({
      ...prev,
      function_params: {
        ...prev.function_params,
        translation: {
          ...prev.function_params.translation,
          target_languages_priority: parseLanguageList(translationPriorityInput),
        },
      },
    }));
  };

  return (
    <div className={`${STYLES.aiCard} grid grid-cols-1 gap-4`}>
      <p className="text-sm font-semibold text-foreground">{t("settings.parameters")}</p>

      {/* Translation language priority */}
      <div className="space-y-2 rounded-md bg-surface p-4">
        <p className="text-xs text-foreground">{t("settings.translationLanguages")}</p>
        <input
          className={STYLES.aiInput}
          value={translationPriorityInput}
          onChange={(event) => setTranslationPriorityInput(event.target.value)}
          onBlur={handleTranslationPriorityChange}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          placeholder="en, zh-CN, ja"
        />
        <p className="text-xs text-foreground-variant">{t("settings.translationLanguagesDesc")}</p>
      </div>

      {/* Writing tone */}
      <SegmentedControl
        label={t("settings.toneOutput")}
        labelClassName="text-xs text-foreground"
        options={tl(WRITING_TONE_OPTIONS)}
        value={config.function_params.writing_improve.tone}
        onChange={(value) => {
          updateConfig((prev) => ({
            ...prev,
            function_params: {
              ...prev.function_params,
              writing_improve: { ...prev.function_params.writing_improve, tone: value },
            },
          }));
        }}
      />

      {/* Prompt optimize output format */}
      <SegmentedControl
        label={t("settings.optimizePromptOutputFormat")}
        labelClassName="text-xs text-foreground"
        options={tl(PROMPT_OUTPUT_OPTIONS)}
        value={config.function_params.prompt_optimize.output_format}
        onChange={(value) => {
          updateConfig((prev) => ({
            ...prev,
            function_params: {
              ...prev.function_params,
              prompt_optimize: { ...prev.function_params.prompt_optimize, output_format: value },
            },
          }));
        }}
      />

      {/* TikTok script duration */}
      <SegmentedControl
        label={t("settings.duration")}
        labelClassName="text-xs text-foreground"
        options={TIKTOK_SCRIPT_DURATION_OPTIONS}
        value={config.function_params.tiktok_script.duration}
        onChange={(value) => {
          updateConfig((prev) => ({
            ...prev,
            function_params: {
              ...prev.function_params,
              tiktok_script: { ...prev.function_params.tiktok_script, duration: value },
            },
          }));
        }}
      />

      {/* TikTok script tone */}
      <SegmentedControl
        label={t("settings.tikTokScriptTone")}
        labelClassName="text-xs text-foreground"
        options={tl(TIKTOK_SCRIPT_TONE_OPTIONS)}
        value={config.function_params.tiktok_script.tone}
        onChange={(value) => {
          updateConfig((prev) => ({
            ...prev,
            function_params: {
              ...prev.function_params,
              tiktok_script: { ...prev.function_params.tiktok_script, tone: value },
            },
          }));
        }}
      />

      {/* X post tone */}
      <SegmentedControl
        label={t("settings.xPostTone")}
        labelClassName="text-xs text-foreground"
        options={tl(X_POST_TONE_OPTIONS)}
        value={config.function_params.x_post.tone}
        onChange={(value) => {
          updateConfig((prev) => ({
            ...prev,
            function_params: { ...prev.function_params, x_post: { ...prev.function_params.x_post, tone: value } },
          }));
        }}
      />

      {/* X post max length */}
      <SegmentedControl
        label={t("settings.xPostMaxLength")}
        labelClassName="text-xs text-foreground"
        options={X_POST_MAX_LENGTH_OPTIONS}
        value={config.function_params.x_post.max_length}
        onChange={(value) => {
          updateConfig((prev) => ({
            ...prev,
            function_params: { ...prev.function_params, x_post: { ...prev.function_params.x_post, max_length: value } },
          }));
        }}
      />
    </div>
  );
};

export default AiParamsSection;
