import React, { useEffect, useRef } from "react";
import type { AiEngineConfig, AiFunctionType } from "../../../../types";
import { getDefaultAiSystemPrompt } from "../../../../types";
import { useI18n } from "../../../../i18n";
import { hasCustomSystemPrompt, BUILTIN_AI_FUNCTION_TYPES } from "../utils";
import { STYLES } from "../constants";
import { SectionTitle } from "./shared";

export interface AiActionSystemPromptsProps {
  config: AiEngineConfig;
  onConfigChange: (config: AiEngineConfig) => void;
}

const PROMPT_SECTION_LABEL_KEYS: Record<AiFunctionType, { titleKey: string; descKey: string }> = {
  translation: { titleKey: "settingsPrompts.translation", descKey: "settingsPrompts.translationDesc" },
  writing_improve: { titleKey: "settingsPrompts.improveWriting", descKey: "settingsPrompts.improveWritingDesc" },
  prompt_optimize: { titleKey: "settingsPrompts.optimizePrompt", descKey: "settingsPrompts.optimizePromptDesc" },
  tiktok_script: { titleKey: "settingsPrompts.tikTokScript", descKey: "settingsPrompts.tikTokScriptDesc" },
  x_post: { titleKey: "settingsPrompts.xPost", descKey: "settingsPrompts.xPostDesc" },
};

function findScrollableParent(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent && parent !== document.body) {
    const { overflowY } = window.getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

export const AiActionSystemPrompts: React.FC<AiActionSystemPromptsProps> = ({ config, onConfigChange }) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);

  // When wheeling over an unfocused textarea, scroll the page instead of the textarea content.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName !== "TEXTAREA") return;
      if (document.activeElement === target) return;

      event.preventDefault();
      const scrollableParent = findScrollableParent(target);
      if (scrollableParent) {
        const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
        scrollableParent.scrollTop += delta;
      }
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, []);

  const handleSystemPromptChange = (functionType: AiFunctionType, value: string) => {
    const system_prompt_override = value.trim() ? value : null;
    onConfigChange({
      ...config,
      function_params: {
        ...config.function_params,
        [functionType]: { ...config.function_params[functionType], system_prompt_override },
      },
    });
  };

  return (
    <div ref={containerRef} className={`${STYLES.aiCard} space-y-4`}>
      <SectionTitle>{t("settings.systemPrompts")}</SectionTitle>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {BUILTIN_AI_FUNCTION_TYPES.map((functionType) => {
          const { titleKey, descKey } = PROMPT_SECTION_LABEL_KEYS[functionType];
          const title = t(titleKey);
          const description = t(descKey);
          const functionParams = config.function_params[functionType];
          const overrideValue = functionParams.system_prompt_override;
          const isCustom = hasCustomSystemPrompt(overrideValue);
          const defaultPrompt = getDefaultAiSystemPrompt(functionType, config.function_params);

          return (
            <div key={functionType} className={`${STYLES.aiCardInner} space-y-2`}>
              <div className="flex flex-wrap items-start justify-between">
                <div>
                  <p className="text-xs text-foreground mb-1">{title}</p>
                  <p className={STYLES.aiSubtitle}>{description}</p>
                </div>
                <button
                  type="button"
                  className={STYLES.aiInlineButton}
                  onClick={() => handleSystemPromptChange(functionType, "")}
                  disabled={!isCustom}
                >
                  {t("settings.restoreDefault")}
                </button>
              </div>
              <textarea
                aria-label={`${title} system prompt`}
                className={`${STYLES.aiTextarea} scrollbar-hide`}
                value={overrideValue ?? ""}
                onChange={(event) => handleSystemPromptChange(functionType, event.target.value)}
                placeholder={defaultPrompt}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default AiActionSystemPrompts;
