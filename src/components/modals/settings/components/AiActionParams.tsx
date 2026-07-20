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
import SegmentedControl from "../../ui/SegmentedControl";
import { SectionTitle } from "./shared";

export interface AiActionParamsProps {
  config: AiEngineConfig;
  onConfigChange: (config: AiEngineConfig) => void;
}

export const AiActionParams: React.FC<AiActionParamsProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();

  const tl = <T extends string>(options: Array<{ value: T; label: string }>) =>
    options.map((o) => ({ ...o, label: t(o.label) }));

  const updateFunctionParam = <K extends keyof AiEngineConfig["function_params"]>(
    key: K,
    patch: Partial<AiEngineConfig["function_params"][K]>,
  ) =>
    onConfigChange({
      ...config,
      function_params: { ...config.function_params, [key]: { ...config.function_params[key], ...patch } },
    });

  const [translationPriorityInput, setTranslationPriorityInput] = useState(
    config.function_params.translation.target_languages_priority.join(", "),
  );

  useEffect(() => {
    setTranslationPriorityInput(config.function_params.translation.target_languages_priority.join(", "));
  }, [config.function_params.translation.target_languages_priority]);

  return (
    <div className={`${STYLES.aiCard} space-y-4`}>
      <SectionTitle>{t("settings.parameters")}</SectionTitle>
      {/* Translation language priority */}
      <div className={STYLES.aiCardInner}>
        <p className="text-xs text-foreground">{t("settings.translationLanguages")}</p>
        <p className="mt-1 text-xs text-foreground-variant">{t("settings.translationLanguagesDesc")}</p>
        <input
          className={`${STYLES.aiInput} mt-2`}
          value={translationPriorityInput}
          onChange={(event) => setTranslationPriorityInput(event.target.value)}
          onBlur={() =>
            updateFunctionParam("translation", {
              target_languages_priority: parseLanguageList(translationPriorityInput),
            })
          }
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          placeholder={t("settings.translationLanguagesPlaceholder")}
        />
      </div>
      {/* Writing tone */}
      <div className={STYLES.aiCardInner}>
        <SegmentedControl
          className="!p-0 !bg-transparent"
          label={t("settings.toneOutput")}
          options={tl(WRITING_TONE_OPTIONS)}
          value={config.function_params.writing_improve.tone}
          onChange={(value) => updateFunctionParam("writing_improve", { tone: value })}
        />
      </div>
      {/* Prompt optimize output format */}
      <div className={STYLES.aiCardInner}>
        <SegmentedControl
          className="!p-0 !bg-transparent"
          label={t("settings.optimizePromptOutputFormat")}
          options={tl(PROMPT_OUTPUT_OPTIONS)}
          value={config.function_params.prompt_optimize.output_format}
          onChange={(value) => updateFunctionParam("prompt_optimize", { output_format: value })}
        />
      </div>
      {/* TikTok script duration */}
      <div className={STYLES.aiCardInner}>
        <SegmentedControl
          className="!p-0 !bg-transparent"
          label={t("settings.duration")}
          options={TIKTOK_SCRIPT_DURATION_OPTIONS}
          value={config.function_params.tiktok_script.duration}
          onChange={(value) => updateFunctionParam("tiktok_script", { duration: value })}
        />
      </div>
      {/* TikTok script tone */}
      <div className={STYLES.aiCardInner}>
        <SegmentedControl
          className="!p-0 !bg-transparent"
          label={t("settings.tikTokScriptTone")}
          options={tl(TIKTOK_SCRIPT_TONE_OPTIONS)}
          value={config.function_params.tiktok_script.tone}
          onChange={(value) => updateFunctionParam("tiktok_script", { tone: value })}
        />
      </div>
      {/* X post tone */}
      <div className={STYLES.aiCardInner}>
        <SegmentedControl
          className="!p-0 !bg-transparent"
          label={t("settings.xPostTone")}
          options={tl(X_POST_TONE_OPTIONS)}
          value={config.function_params.x_post.tone}
          onChange={(value) => updateFunctionParam("x_post", { tone: value })}
        />
      </div>
      {/* X post max length */}
      <div className={STYLES.aiCardInner}>
        <SegmentedControl
          className="!p-0 !bg-transparent"
          label={t("settings.xPostMaxLength")}
          options={X_POST_MAX_LENGTH_OPTIONS}
          value={config.function_params.x_post.max_length}
          onChange={(value) => updateFunctionParam("x_post", { max_length: value })}
        />
      </div>
    </div>
  );
};

export default AiActionParams;
