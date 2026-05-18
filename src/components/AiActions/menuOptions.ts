import type { AiEngineConfig, AiProviderConfig } from "../../types";
import { Sparkles } from "../icons";
import { BUILTIN_AI_MENU_OPTIONS } from "./constants";
import type { AiMenuOption, AiMenuOptionSummary } from "./types";

function resolveProviderById(config: AiEngineConfig, providerId: string | null | undefined): AiProviderConfig | null {
  if (!providerId) {
    return null;
  }
  return config.providers.find((provider) => provider.id === providerId) || null;
}

function resolveBoundProvider(config: AiEngineConfig, functionType: string): AiProviderConfig | null {
  return resolveProviderById(config, config.bindings[functionType as keyof typeof config.bindings]?.instance_id);
}

function resolveCustomBoundProvider(
  config: AiEngineConfig,
  customFunction: { provider_instance_id?: string | null },
): AiProviderConfig | null {
  return resolveProviderById(config, customFunction.provider_instance_id);
}

export function resolveOptionProvider(config: AiEngineConfig, option: AiMenuOption): AiProviderConfig | null {
  return option.kind === "builtin" ?
      resolveBoundProvider(config, option.functionType)
    : resolveCustomBoundProvider(config, option.config);
}

export function getUnboundProviderMessage(option: AiMenuOption): string {
  return option.kind === "custom" ?
      "This custom function is not bound to an LLM. Please bind a provider in AI engine settings."
    : "This built-in function is not bound to an LLM. Please bind a provider in AI engine settings.";
}

export function resolveMenuOptions(aiEngineConfig: AiEngineConfig): AiMenuOption[] {
  const customOptions: AiMenuOption[] = (aiEngineConfig.custom_functions ?? [])
    .filter((customFunction) => customFunction.enabled)
    .map((customFunction) => ({
      id: `custom:${customFunction.id}`,
      kind: "custom",
      config: customFunction,
      label: customFunction.name.trim() || "Custom Function",
      icon: Sparkles,
      iconTestId: `content-item-ai-menu-icon-custom-${customFunction.id}`,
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
