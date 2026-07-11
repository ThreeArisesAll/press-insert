import type { AiEngineConfig, AiProviderConfig } from "../../types";
import { Sparkles } from "../Icon";
import { BUILTIN_AI_MENU_OPTIONS } from "./constants";
import type { AiMenuOption, AiMenuOptionSummary } from "./types";

function resolveProviderById(config: AiEngineConfig, providerId: string | null | undefined): AiProviderConfig | null {
  if (!providerId) {
    return null;
  }
  return config.providers.find((provider) => provider.id === providerId) || null;
}

export function resolveOptionProvider(config: AiEngineConfig, option: AiMenuOption): AiProviderConfig | null {
  const providerId =
    option.kind === "builtin" ?
      config.bindings[option.functionType as keyof typeof config.bindings]?.instance_id
    : option.config.provider_instance_id;
  return resolveProviderById(config, providerId);
}

export function getUnboundProviderMessage(option: AiMenuOption): string {
  return option.kind === "custom" ?
      "This custom function is not bound to an LLM. Please bind a provider in AI engine settings."
    : "This built-in function is not bound to an LLM. Please bind a provider in AI engine settings.";
}

export function resolveMenuOptions(aiEngineConfig: AiEngineConfig): AiMenuOption[] {
  const customOptions: AiMenuOption[] = (aiEngineConfig.custom_functions ?? [])
    .filter((customAction) => customAction.enabled)
    .map((customAction) => ({
      id: `custom:${customAction.id}`,
      kind: "custom",
      config: customAction,
      label: customAction.name.trim() || "Custom Function",
      icon: Sparkles,
      iconTestId: `content-item-ai-menu-icon-custom-${customAction.id}`,
    }));

  return [...BUILTIN_AI_MENU_OPTIONS, ...customOptions];
}

export function resolveAiMenuOptions(aiEngineConfig: AiEngineConfig): AiMenuOptionSummary[] {
  return resolveMenuOptions(aiEngineConfig).map((option) => ({
    id: option.id,
    label: option.label,
    icon: option.icon,
  }));
}
