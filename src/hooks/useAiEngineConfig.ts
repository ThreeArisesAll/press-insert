import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAiEngineConfig as getAiEngineConfigApi,
  setAiEngineConfig as setAiEngineConfigApi,
  validateAiProvider as validateAiProviderApi,
} from "../api/tauri";
import type { AiEngineConfig, AiProviderConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { isTauriEnvironment } from "../utils/tauriEnvironment";

interface UseAiEngineConfigResult {
  aiEngineConfig: AiEngineConfig;
  handleAiEngineConfigChange: (config: AiEngineConfig) => void;
  handleValidateAiProvider: (
    provider: AiProviderConfig
  ) => ReturnType<typeof validateAiProviderApi>;
}

export function useAiEngineConfig(): UseAiEngineConfigResult {
  const [aiEngineConfig, setAiEngineConfig] = useState<AiEngineConfig>(DEFAULT_AI_ENGINE_CONFIG);
  const aiConfigHydratedRef = useRef(false);

  const handleAiEngineConfigChange = useCallback((config: AiEngineConfig) => {
    setAiEngineConfig(config);
  }, []);

  const handleValidateAiProvider = useCallback((provider: AiProviderConfig) => {
    return validateAiProviderApi({
      provider_type: provider.provider_type,
      api_base_url: provider.api_base_url,
      api_key: provider.api_key,
      model: provider.model,
      max_tokens: provider.max_tokens,
      temperature: provider.temperature,
      timeout_ms: provider.timeout_ms,
      instance_id: provider.id,
    });
  }, []);

  useEffect(() => {
    if (!isTauriEnvironment()) {
      aiConfigHydratedRef.current = true;
      return;
    }

    let cancelled = false;

    void getAiEngineConfigApi()
      .then((config) => {
        if (cancelled) {
          return;
        }

        setAiEngineConfig(config);
        aiConfigHydratedRef.current = true;
      })
      .catch((error) => {
        console.error("[useAiEngineConfig] Failed to load AI engine config:", error);
        aiConfigHydratedRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isTauriEnvironment() || !aiConfigHydratedRef.current) {
      return;
    }

    const timer = setTimeout(() => {
      void setAiEngineConfigApi(aiEngineConfig).catch((error) => {
        console.error("[useAiEngineConfig] Failed to persist AI engine config:", error);
      });
    }, 250);

    return () => clearTimeout(timer);
  }, [aiEngineConfig]);

  return {
    aiEngineConfig,
    handleAiEngineConfigChange,
    handleValidateAiProvider,
  };
}
