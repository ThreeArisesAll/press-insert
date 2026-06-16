import React, { useMemo } from "react";
import type { AiEngineConfig, AiProviderConfig, AiProviderType, AiValidateProviderResult } from "../../../../types";
import { useI18n } from "../../../../i18n";
import {
  createProviderDraft,
  bindUnboundBuiltinsToProvider,
  unbindProviderFromBuiltins,
  clearCustomFunctionProviderReferences,
  updateProviderById,
  getValidationMessageClass,
  buildProviderOptions,
  isAiConfigReady,
} from "../utils";
import { PROVIDER_TYPE_OPTIONS, STYLES } from "../constants";
import { ModalButton } from "../../common/ModalTemplate";
import Select from "../../../ui/Select";

/**
 * Props interface for ProviderConfigSection component
 */
export interface ProviderConfigSectionProps {
  /**
   * Current AI engine configuration
   */
  config: AiEngineConfig;

  /**
   * Configuration update callback
   */
  onConfigChange: (config: AiEngineConfig) => void;

  /**
   * Provider validation callback
   */
  onValidateProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;

  /**
   * ID of the Provider currently being edited
   */
  editingProviderId: string | null;

  /**
   * Editing state update callback
   */
  onEditingProviderIdChange: (id: string | null) => void;

  /**
   * Validation loading state
   */
  validationLoadingId: string | null;

  /**
   * Validation loading state update callback
   */
  onValidationLoadingIdChange: (id: string | null) => void;

  /**
   * Validation messages map
   */
  validationMessages: Record<string, string>;

  /**
   * Validation messages update callback
   * Supports direct value or functional update
   */
  onValidationMessagesChange: (
    messages: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
  ) => void;
}

/**
 * Provider configuration section component
 * Responsible for managing AI Provider configuration, validation, and binding
 */
export const ProviderConfigSection: React.FC<ProviderConfigSectionProps> = ({
  config,
  onConfigChange,
  onValidateProvider,
  editingProviderId,
  onEditingProviderIdChange,
  validationLoadingId,
  onValidationLoadingIdChange,
  validationMessages,
  onValidationMessagesChange,
}) => {
  const { t } = useI18n();

  /**
   * Helper function to update configuration
   */
  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  /**
   * Provider currently being edited
   */
  const editingProvider = useMemo(() => {
    if (!editingProviderId) return null;
    return config.providers.find((provider) => provider.id === editingProviderId) ?? null;
  }, [config.providers, editingProviderId]);

  /**
   * Provider options list (for dropdown selection)
   */
  const providerOptions = useMemo(() => {
    return buildProviderOptions(config.providers, t("settings.notConfigured"));
  }, [config.providers, t]);

  /**
   * Whether there are configured Providers
   */
  const isConfigReady = isAiConfigReady(config);

  /**
   * Add new Provider
   */
  const handleAddProvider = () => {
    const provider = createProviderDraft();
    updateConfig((prev) => ({
      ...prev,
      providers: [...prev.providers, provider],
      bindings: prev.providers.length === 0 ? bindUnboundBuiltinsToProvider(prev.bindings, provider.id) : prev.bindings,
    }));
    onEditingProviderIdChange(provider.id);
  };

  /**
   * Delete Provider
   */
  const handleDeleteProvider = (providerId: string) => {
    updateConfig((prev) => ({
      ...prev,
      providers: prev.providers.filter((provider) => provider.id !== providerId),
      bindings: unbindProviderFromBuiltins(prev.bindings, providerId),
      custom_functions: clearCustomFunctionProviderReferences(prev.custom_functions, providerId),
    }));
    if (editingProviderId === providerId) {
      onEditingProviderIdChange(null);
    }
  };

  /**
   * Update Provider field
   */
  const handleProviderFieldChange = <K extends keyof AiProviderConfig>(
    providerId: string,
    key: K,
    value: AiProviderConfig[K],
  ) => {
    updateConfig((prev) => ({
      ...prev,
      providers: updateProviderById(prev.providers, providerId, (provider) => ({ ...provider, [key]: value })),
    }));
  };

  /**
   * Validate Provider connection
   */
  const handleProviderValidation = async (provider: AiProviderConfig) => {
    onValidationLoadingIdChange(provider.id);
    try {
      const result = await onValidateProvider(provider);
      onValidationMessagesChange((prev) => ({
        ...prev,
        [provider.id]:
          result.ok ?
            `Connection successful${result.latency_ms ? ` (${result.latency_ms}ms)` : ""}`
          : result.error || "Validation failed",
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      onValidationMessagesChange((prev) => ({ ...prev, [provider.id]: message }));
    } finally {
      onValidationLoadingIdChange(null);
    }
  };

  /**
   * Update binding configuration
   */
  const handleBindingChange = (functionType: keyof AiEngineConfig["bindings"], instanceId: string | null) => {
    updateConfig((prev) => ({ ...prev, bindings: { ...prev.bindings, [functionType]: { instance_id: instanceId } } }));
  };

  /**
   * Built-in function binding configuration list
   */
  const bindingConfigs = [
    { key: "translation" as const, label: t("aiBuiltinFunc.translate") },
    { key: "writing_improve" as const, label: t("aiBuiltinFunc.improveWriting") },
    { key: "prompt_optimize" as const, label: t("aiBuiltinFunc.optimizePrompt") },
    { key: "tiktok_script" as const, label: t("aiBuiltinFunc.tikTokScript") },
    { key: "x_post" as const, label: t("aiBuiltinFunc.xPost") },
  ];

  return (
    <div className="space-y-4">
      {/* Provider list */}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{t("settings.aiEngine")}</h3>
        <ModalButton
          type="button"
          variant="secondary"
          fullWidth={false}
          className="px-3 py-2 text-xs !rounded-sm"
          onClick={handleAddProvider}
        >
          {t("settings.addProvider")}
        </ModalButton>
      </div>

      <div className="space-y-2">
        {config.providers.length === 0 ?
          <div className={`${STYLES.aiCard} text-xs text-foreground-variant`}>{t("settings.noProviders")}</div>
        : config.providers.map((provider) => (
            <div key={provider.id} className={`${STYLES.aiCard} space-y-2`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm text-foreground">{provider.name}</p>
                  <p className={STYLES.aiSubtitle}>
                    {provider.provider_type} · {provider.model}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className={STYLES.aiInlineButton}
                    onClick={() => onEditingProviderIdChange(provider.id)}
                    aria-label={t("settings.edit")}
                  >
                    {t("settings.edit").toUpperCase()}
                  </button>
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
                <p className={`text-xs ${getValidationMessageClass(validationMessages[provider.id])}`}>
                  {validationMessages[provider.id]}
                </p>
              )}
            </div>
          ))
        }
      </div>

      {/* Provider edit form */}
      {editingProvider && (
        <div className={`${STYLES.aiCard} space-y-2`}>
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-foreground">{t("settings.edit")}</p>
            <button
              type="button"
              className="text-sm text-foreground transition-colors duration-200 hover:text-secondary"
              onClick={() => onEditingProviderIdChange(null)}
            >
              {t("common.close")}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2">
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.providerName")}</p>
              <input
                className={STYLES.aiInput}
                value={editingProvider.name}
                onChange={(event) => handleProviderFieldChange(editingProvider.id, "name", event.target.value)}
                placeholder="Provider name"
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.providerType")}</p>
              <Select
                value={editingProvider.provider_type}
                onChange={(value) =>
                  handleProviderFieldChange(editingProvider.id, "provider_type", value as AiProviderType)
                }
                options={PROVIDER_TYPE_OPTIONS}
                className={STYLES.aiSelect}
                menuClassName="border border-border/20"
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.endpoint")}</p>
              <input
                className={STYLES.aiInput}
                value={editingProvider.api_base_url}
                onChange={(event) => handleProviderFieldChange(editingProvider.id, "api_base_url", event.target.value)}
                placeholder="https://api.openai.com/v1"
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.apiKey")}</p>
              <input
                className={STYLES.aiInput}
                type="password"
                value={editingProvider.api_key}
                onChange={(event) => handleProviderFieldChange(editingProvider.id, "api_key", event.target.value)}
                placeholder="sk-..."
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.model")}</p>
              <input
                className={STYLES.aiInput}
                value={editingProvider.model}
                onChange={(event) => handleProviderFieldChange(editingProvider.id, "model", event.target.value)}
                placeholder="gpt-5.4"
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.maxTokens")}</p>
              <input
                className={STYLES.aiInput}
                type="number"
                value={editingProvider.max_tokens}
                onChange={(event) =>
                  handleProviderFieldChange(editingProvider.id, "max_tokens", Number(event.target.value || 0))
                }
                placeholder="12800"
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.temperature")}</p>
              <input
                className={STYLES.aiInput}
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={editingProvider.temperature}
                onChange={(event) =>
                  handleProviderFieldChange(editingProvider.id, "temperature", Number(event.target.value || 0))
                }
                placeholder="0.3"
              />
            </div>
            <div className="space-y-1">
              <p className="text-sm text-foreground">{t("settings.timeout")}</p>
              <input
                className={STYLES.aiInput}
                type="number"
                value={editingProvider.timeout_ms}
                onChange={(event) =>
                  handleProviderFieldChange(editingProvider.id, "timeout_ms", Number(event.target.value || 0))
                }
                placeholder="30000"
              />
            </div>
          </div>
        </div>
      )}

      {/* Provider binding configuration */}
      <div className={`${STYLES.aiCard} grid grid-cols-1 gap-4`}>
        <p className="text-sm font-semibold text-foreground">{t("settings.providerBindings")}</p>
        <div className="grid grid-cols-1 gap-2">
          {bindingConfigs.map(({ key, label }) => (
            <div key={key} className="space-y-2 rounded-md bg-surface p-4">
              <p className="text-sm text-foreground">{label}</p>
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
                className={STYLES.aiSelect}
                menuClassName="border border-border/20"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ProviderConfigSection;
