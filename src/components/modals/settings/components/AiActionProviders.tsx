import React, { useMemo, useState } from "react";
import type {
  AiEngineConfig,
  AiFunctionType,
  AiProviderConfig,
  AiProviderType,
  AiValidateProviderResult,
} from "../../../../types";
import { useI18n } from "../../../../i18n";
import { errorMessage } from "../../../../utils/errors";
import {
  createProviderDraft,
  generateProviderDefaultName,
  unbindProviderFromBuiltins,
  clearCustomActionProviderReferences,
  updateProviderById,
  getValidationMessageClass,
  buildProviderOptions,
  isAiConfigReady,
  sanitizeNumberInput,
  findDuplicateNameErrors,
} from "../utils";
import { PROVIDER_TYPE_OPTIONS, STYLES } from "../constants";
import { ModalButton } from "../../common/ModalTemplate";
import { Select } from "../../ui/Select";
import { SectionTitle } from "./shared";

export interface AiActionProvidersProps {
  config: AiEngineConfig;
  onConfigChange: (config: AiEngineConfig) => void;
  onValidateProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
}

const TEXT_FIELDS: Array<{
  key: "api_base_url" | "api_key" | "model";
  labelKey: string;
  placeholder: string;
  type?: string;
}> = [
  { key: "api_base_url", labelKey: "settings.endpoint", placeholder: "https://api.openai.com/v1" },
  { key: "api_key", labelKey: "settings.apiKey", placeholder: "sk-...", type: "password" },
  { key: "model", labelKey: "settings.model", placeholder: "gpt-5.5" },
];

const NUMBER_FIELDS: Array<{
  key: "max_tokens" | "temperature" | "timeout_ms";
  labelKey: string;
  min: number;
  max: number;
  isInteger: boolean;
  step?: string;
  placeholder: string;
}> = [
  { key: "max_tokens", labelKey: "settings.maxTokens", min: 1, max: 200000, isInteger: true, placeholder: "12800" },
  {
    key: "temperature",
    labelKey: "settings.temperature",
    min: 0,
    max: 2,
    isInteger: false,
    step: "0.1",
    placeholder: "0.3",
  },
  { key: "timeout_ms", labelKey: "settings.timeout", min: 0, max: 600000, isInteger: true, placeholder: "30000" },
];

const BINDING_FIELDS: Array<{ key: AiFunctionType; labelKey: string }> = [
  { key: "translation", labelKey: "builtinAiAction.translate" },
  { key: "writing_improve", labelKey: "builtinAiAction.improveWriting" },
  { key: "prompt_optimize", labelKey: "builtinAiAction.optimizePrompt" },
  { key: "tiktok_script", labelKey: "builtinAiAction.tikTokScript" },
  { key: "x_post", labelKey: "builtinAiAction.xPost" },
];

export const AiActionProviders: React.FC<AiActionProvidersProps> = ({ config, onConfigChange, onValidateProvider }) => {
  const { t } = useI18n();

  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  const providerOptions = useMemo(() => {
    return buildProviderOptions(config.providers, t("settings.notConfigured"));
  }, [config.providers, t]);

  const isConfigReady = isAiConfigReady(config);

  const [validationLoadingId, setValidationLoadingId] = useState<string | null>(null);
  const [validationMessages, setValidationMessages] = useState<Record<string, string>>({});
  const [nameErrors, setNameErrors] = useState<Record<string, string>>({});

  const handleAddProvider = () => {
    const provider = createProviderDraft();
    updateConfig((prev) => ({ ...prev, providers: [...prev.providers, provider] }));
  };

  const handleDeleteProvider = (providerId: string) => {
    updateConfig((prev) => ({
      ...prev,
      providers: prev.providers.filter((provider) => provider.id !== providerId),
      bindings: unbindProviderFromBuiltins(prev.bindings, providerId),
      custom_functions: clearCustomActionProviderReferences(prev.custom_functions, providerId),
    }));
    setNameErrors((prev) => {
      const { [providerId]: _, ...rest } = prev;
      return rest;
    });
  };

  const handleProviderFieldChange = <K extends keyof AiProviderConfig>(
    providerId: string,
    key: K,
    value: AiProviderConfig[K],
  ) => {
    updateConfig((prev) => {
      const nextProviders = updateProviderById(prev.providers, providerId, (provider) => ({
        ...provider,
        [key]: value,
      }));

      if (key === "name") {
        setNameErrors(
          findDuplicateNameErrors(
            nextProviders,
            (p) => p.name,
            (p) => p.id,
            t("settings.providerNameDuplicate"),
          ),
        );
      }

      return { ...prev, providers: nextProviders };
    });
  };

  const handleProviderValidation = async (provider: AiProviderConfig) => {
    setValidationLoadingId(provider.id);
    const frontendTimeoutMs = (provider.timeout_ms > 0 ? provider.timeout_ms : 30000) + 5000;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("Validation timed out. Please retry.")), frontendTimeoutMs);
    });
    try {
      const result = await Promise.race([onValidateProvider(provider), timeoutPromise]);
      setValidationMessages((prev) => ({
        ...prev,
        [provider.id]:
          result.ok ?
            `Connection successful${result.latency_ms ? ` (${result.latency_ms}ms).` : ""}`
          : result.error || "Validation failed.",
      }));
    } catch (error) {
      const message = errorMessage(error);
      setValidationMessages((prev) => ({ ...prev, [provider.id]: message }));
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setValidationLoadingId(null);
    }
  };

  const handleBindingChange = (functionType: keyof AiEngineConfig["bindings"], instanceId: string | null) => {
    updateConfig((prev) => ({ ...prev, bindings: { ...prev.bindings, [functionType]: { instance_id: instanceId } } }));
  };

  return (
    <div className={`${STYLES.aiCard} space-y-4`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">{t("settings.aiProviders")}</p>
        <ModalButton
          type="button"
          variant="secondary"
          fullWidth={false}
          className="text-xs"
          onClick={handleAddProvider}
        >
          {t("settings.addProvider")}
        </ModalButton>
      </div>

      {config.providers.length === 0 ?
        <div className={`${STYLES.aiCardInner} text-xs text-foreground-variant`}>{t("settings.noProviders")}</div>
      : config.providers.map((provider) => (
          <div key={provider.id} className={`${STYLES.aiCardInner} space-y-2`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground">
                  {provider.name.trim() ?
                    provider.name
                  : <span className="text-foreground-variant">{t("settings.providerNamePlaceholder")}</span>}
                </p>
                <p className={STYLES.aiSubtitle}>
                  {PROVIDER_TYPE_OPTIONS.find((option) => option.value === provider.provider_type)?.label ??
                    provider.provider_type}{" "}
                  {provider.model}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={STYLES.aiInlineButton}
                  onClick={() => void handleProviderValidation(provider)}
                  disabled={validationLoadingId === provider.id}
                  aria-label={t("settings.test")}
                >
                  {validationLoadingId === provider.id ?
                    `${t("settings.test").toUpperCase()}ING...`
                  : t("settings.test").toUpperCase()}
                </button>
                <button
                  type="button"
                  className={STYLES.aiDangerButton}
                  onClick={() => handleDeleteProvider(provider.id)}
                  aria-label={t("settings.delete")}
                >
                  {t("settings.delete").toUpperCase()}
                </button>
              </div>
            </div>

            {validationMessages[provider.id] && (
              <div className="bg-secondary p-3 rounded-sm">
                <p className={`text-xs !text-background ${getValidationMessageClass(validationMessages[provider.id])}`}>
                  {validationMessages[provider.id]}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2">
              <div className="space-y-2">
                <p className="text-xs text-foreground">{t("settings.providerName")}</p>
                <input
                  className={STYLES.aiInput}
                  value={provider.name}
                  onChange={(event) => handleProviderFieldChange(provider.id, "name", event.target.value)}
                  onBlur={() => {
                    if (!provider.name) {
                      handleProviderFieldChange(provider.id, "name", generateProviderDefaultName());
                    }
                  }}
                  placeholder={t("settings.providerNamePlaceholder")}
                />
                {nameErrors[provider.id] && (
                  <div className="bg-secondary p-3 rounded-sm">
                    <p className="text-xs !text-background">{nameErrors[provider.id]}</p>
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <p className="text-xs text-foreground">{t("settings.providerType")}</p>
                <Select
                  value={provider.provider_type}
                  onChange={(value) => handleProviderFieldChange(provider.id, "provider_type", value as AiProviderType)}
                  options={PROVIDER_TYPE_OPTIONS}
                  triggerClassName={STYLES.aiSelect}
                />
              </div>
              {TEXT_FIELDS.map((f) => (
                <div key={f.key} className="space-y-2">
                  <p className="text-xs text-foreground">{t(f.labelKey)}</p>
                  <input
                    className={STYLES.aiInput}
                    type={f.type}
                    value={provider[f.key]}
                    onChange={(e) => handleProviderFieldChange(provider.id, f.key, e.target.value)}
                    placeholder={f.placeholder}
                  />
                </div>
              ))}
              {NUMBER_FIELDS.map((f) => (
                <div key={f.key} className="space-y-2">
                  <p className="text-xs text-foreground">{t(f.labelKey)}</p>
                  <input
                    className={STYLES.aiInput}
                    type="number"
                    min={f.min}
                    max={f.max}
                    step={f.step}
                    value={provider[f.key]}
                    onChange={(e) =>
                      handleProviderFieldChange(
                        provider.id,
                        f.key,
                        sanitizeNumberInput(e.target.value, f.min, f.max, f.isInteger),
                      )
                    }
                    placeholder={f.placeholder}
                  />
                </div>
              ))}
            </div>
          </div>
        ))
      }

      <SectionTitle>{t("settings.providerBindings")}</SectionTitle>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {BINDING_FIELDS.map(({ key, labelKey }) => (
          <div key={key} className={`${STYLES.aiCardInner} space-y-2`}>
            <p className="text-xs text-foreground">{t(labelKey)}</p>
            <Select
              value={config.bindings[key].instance_id}
              onChange={(value) => {
                const nextValue = String(value) === "__none__" ? null : String(value);
                handleBindingChange(key, nextValue);
              }}
              options={providerOptions}
              placeholder={
                isConfigReady ? t("settings.selectProviderPlaceholder") : t("settings.noProviderPlaceholder")
              }
              disabled={!isConfigReady}
              triggerClassName={`${STYLES.aiSelect} !w-full`}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

export default AiActionProviders;
