import React, { useMemo } from "react";
import type { AiEngineConfig, AiProviderConfig, AiProviderType, AiValidateProviderResult } from "../../../../types";
import { useI18n } from "../../../../i18n";
import {
  createProviderDraft,
  generateProviderDefaultName,
  bindUnboundBuiltinsToProvider,
  unbindProviderFromBuiltins,
  clearCustomFunctionProviderReferences,
  updateProviderById,
  getValidationMessageClass,
  buildProviderOptions,
  isAiConfigReady,
  sanitizeNumberInput,
} from "../utils";
import { PROVIDER_TYPE_OPTIONS, STYLES } from "../constants";
import { ModalButton } from "../../common/ModalTemplate";
import Select from "../../../ui/Select";

export interface AiActionProvidersProps {
  config: AiEngineConfig;
  onConfigChange: (config: AiEngineConfig) => void;
  onValidateProvider: (provider: AiProviderConfig) => Promise<AiValidateProviderResult>;
}

export const AiActionProviders: React.FC<AiActionProvidersProps> = ({ config, onConfigChange, onValidateProvider }) => {
  const { t } = useI18n();

  const updateConfig = (updater: (prev: AiEngineConfig) => AiEngineConfig) => {
    onConfigChange(updater(config));
  };

  const providerOptions = useMemo(() => {
    return buildProviderOptions(config.providers, t("settings.notConfigured"));
  }, [config.providers, t]);

  const isConfigReady = isAiConfigReady(config);

  const [validationLoadingId, setValidationLoadingId] = React.useState<string | null>(null);
  const [validationMessages, setValidationMessages] = React.useState<Record<string, string>>({});
  const [nameErrors, setNameErrors] = React.useState<Record<string, string>>({});
  const addingRef = React.useRef(false);

  const handleAddProvider = () => {
    if (addingRef.current) return;
    addingRef.current = true;
    const provider = createProviderDraft();
    updateConfig((prev) => ({
      ...prev,
      providers: [...prev.providers, provider],
      bindings: prev.providers.length === 0 ? bindUnboundBuiltinsToProvider(prev.bindings, provider.id) : prev.bindings,
    }));
    addingRef.current = false;
  };

  const handleDeleteProvider = (providerId: string) => {
    updateConfig((prev) => ({
      ...prev,
      providers: prev.providers.filter((provider) => provider.id !== providerId),
      bindings: unbindProviderFromBuiltins(prev.bindings, providerId),
      custom_functions: clearCustomFunctionProviderReferences(prev.custom_functions, providerId),
    }));
    setNameErrors((prev) => {
      const { [providerId]: _, ...rest } = prev;
      return rest;
    });
  };

  const computeNameErrors = (providers: AiProviderConfig[]): Record<string, string> => {
    const errors: Record<string, string> = {};
    const nameCounts = new Map<string, string[]>();

    for (const p of providers) {
      const trimmed = p.name.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      const ids = nameCounts.get(key) ?? [];
      ids.push(p.id);
      nameCounts.set(key, ids);
    }

    const duplicateMessage = t("settings.providerNameDuplicate");
    for (const ids of nameCounts.values()) {
      if (ids.length > 1) {
        for (const id of ids) {
          errors[id] = duplicateMessage;
        }
      }
    }

    return errors;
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
        setNameErrors(computeNameErrors(nextProviders));
      }

      return { ...prev, providers: nextProviders };
    });
  };

  const handleProviderValidation = async (provider: AiProviderConfig) => {
    setValidationLoadingId(provider.id);
    // 前端兜底超时：后端 HTTP 超时（timeout_ms 或默认 30s）+ 5s 缓冲，避免 IPC 卡住时按钮永久禁用
    const frontendTimeoutMs = (provider.timeout_ms > 0 ? provider.timeout_ms : 30000) + 5000;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error("Validation timed out. Please retry or increase timeout setting.")),
        frontendTimeoutMs,
      );
    });
    try {
      const result = await Promise.race([onValidateProvider(provider), timeoutPromise]);
      setValidationMessages((prev) => ({
        ...prev,
        [provider.id]:
          result.ok ?
            `Connection successful${result.latency_ms ? ` (${result.latency_ms}ms)` : ""}`
          : result.error || "Validation failed",
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setValidationMessages((prev) => ({ ...prev, [provider.id]: message }));
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setValidationLoadingId(null);
    }
  };

  const handleBindingChange = (functionType: keyof AiEngineConfig["bindings"], instanceId: string | null) => {
    updateConfig((prev) => ({ ...prev, bindings: { ...prev.bindings, [functionType]: { instance_id: instanceId } } }));
  };

  const bindingConfigs = [
    { key: "translation" as const, label: t("aiBuiltinFunc.translate") },
    { key: "writing_improve" as const, label: t("aiBuiltinFunc.improveWriting") },
    { key: "prompt_optimize" as const, label: t("aiBuiltinFunc.optimizePrompt") },
    { key: "tiktok_script" as const, label: t("aiBuiltinFunc.tikTokScript") },
    { key: "x_post" as const, label: t("aiBuiltinFunc.xPost") },
  ];

  return (
    <div className={`${STYLES.aiCard} grid grid-cols-1 gap-4`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{t("settings.aiProviders")}</p>
        <ModalButton
          type="button"
          variant="secondary"
          fullWidth={false}
          className="!px-3 !py-2 !text-xs"
          onClick={handleAddProvider}
        >
          {t("settings.addProvider")}
        </ModalButton>
      </div>

      {config.providers.length === 0 ?
        <div className={`${STYLES.aiCardInner} text-xs text-foreground-variant`}>{t("settings.noProviders")}</div>
      : config.providers.map((provider) => (
          <div key={provider.id} className={`${STYLES.aiCardInner} space-y-4`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-2">
                <p className="text-sm font-semibold text-foreground">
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
              <div className="bg-secondary p-4 rounded-sm">
                <p className={`text-xs !text-background ${getValidationMessageClass(validationMessages[provider.id])}`}>
                  {validationMessages[provider.id]}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.providerName")}</p>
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
                  <div className="bg-secondary p-4 rounded-sm">
                    <p className="text-xs !text-background">{nameErrors[provider.id]}</p>
                  </div>
                )}
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.providerType")}</p>
                <Select
                  value={provider.provider_type}
                  onChange={(value) => handleProviderFieldChange(provider.id, "provider_type", value as AiProviderType)}
                  options={PROVIDER_TYPE_OPTIONS}
                  className={STYLES.aiSelect}
                  menuClassName="border border-border/20"
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.endpoint")}</p>
                <input
                  className={STYLES.aiInput}
                  value={provider.api_base_url}
                  onChange={(event) => handleProviderFieldChange(provider.id, "api_base_url", event.target.value)}
                  placeholder="https://api.openai.com/v1"
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.apiKey")}</p>
                <input
                  className={STYLES.aiInput}
                  type="password"
                  value={provider.api_key}
                  onChange={(event) => handleProviderFieldChange(provider.id, "api_key", event.target.value)}
                  placeholder="sk-..."
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.model")}</p>
                <input
                  className={STYLES.aiInput}
                  value={provider.model}
                  onChange={(event) => handleProviderFieldChange(provider.id, "model", event.target.value)}
                  placeholder="gpt-5.5"
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.maxTokens")}</p>
                <input
                  className={STYLES.aiInput}
                  type="number"
                  min="1"
                  max="200000"
                  value={provider.max_tokens}
                  onChange={(event) =>
                    handleProviderFieldChange(
                      provider.id,
                      "max_tokens",
                      sanitizeNumberInput(event.target.value, 1, 200000),
                    )
                  }
                  placeholder="12800"
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.temperature")}</p>
                <input
                  className={STYLES.aiInput}
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={provider.temperature}
                  onChange={(event) =>
                    handleProviderFieldChange(
                      provider.id,
                      "temperature",
                      sanitizeNumberInput(event.target.value, 0, 2, false),
                    )
                  }
                  placeholder="0.3"
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm text-foreground">{t("settings.timeout")}</p>
                <input
                  className={STYLES.aiInput}
                  type="number"
                  min="0"
                  max="600000"
                  value={provider.timeout_ms}
                  onChange={(event) =>
                    handleProviderFieldChange(
                      provider.id,
                      "timeout_ms",
                      sanitizeNumberInput(event.target.value, 0, 600000),
                    )
                  }
                  placeholder="30000"
                />
              </div>
            </div>
          </div>
        ))
      }

      <p className="text-sm font-semibold text-foreground">{t("settings.providerBindings")}</p>
      <div className="grid grid-cols-1 gap-4">
        {bindingConfigs.map(({ key, label }) => (
          <div key={key} className={`${STYLES.aiCardInner} space-y-4`}>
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
  );
};

export default AiActionProviders;
