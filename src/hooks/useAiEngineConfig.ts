import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAiEngineConfig as getAiEngineConfigApi,
  setAiEngineConfig as setAiEngineConfigApi,
  validateAiProvider as validateAiProviderApi,
  toTaskProviderConfig,
} from "../api";
import type { AiEngineConfig, AiProviderConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
interface UseAiEngineConfigResult {
  aiEngineConfig: AiEngineConfig;
  handleAiEngineConfigChange: (config: AiEngineConfig) => void;
  handleValidateAiProvider: (provider: AiProviderConfig) => ReturnType<typeof validateAiProviderApi>;
}

export function useAiEngineConfig(): UseAiEngineConfigResult {
  const [aiEngineConfig, setAiEngineConfig] = useState<AiEngineConfig>(DEFAULT_AI_ENGINE_CONFIG);
  const aiConfigHydratedRef = useRef(false);

  // ponytail: setAiEngineConfig is already a stable identity; no useCallback wrapper needed.
  const handleValidateAiProvider = useCallback(
    (provider: AiProviderConfig) => validateAiProviderApi(toTaskProviderConfig(provider)),
    [],
  );

  useEffect(() => {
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
    if (!aiConfigHydratedRef.current) {
      return;
    }

    const timer = setTimeout(() => {
      void setAiEngineConfigApi(aiEngineConfig).catch((error) => {
        console.error("[useAiEngineConfig] Failed to persist AI engine config:", error);
      });
    }, 250);

    return () => clearTimeout(timer);
  }, [aiEngineConfig]);

  return { aiEngineConfig, handleAiEngineConfigChange: setAiEngineConfig, handleValidateAiProvider };
}
