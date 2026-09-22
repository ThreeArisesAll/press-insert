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
  isAiEngineConfigLoaded: boolean;
  handleAiEngineConfigChange: (config: AiEngineConfig) => void;
  handleValidateAiProvider: (provider: AiProviderConfig) => ReturnType<typeof validateAiProviderApi>;
}

export function useAiEngineConfig(): UseAiEngineConfigResult {
  const [aiEngineConfig, setAiEngineConfig] = useState<AiEngineConfig>(DEFAULT_AI_ENGINE_CONFIG);
  const [isAiEngineConfigLoaded, setIsAiEngineConfigLoaded] = useState(false);
  const aiConfigDirtyRef = useRef(false);

  const handleAiEngineConfigChange = useCallback((config: AiEngineConfig) => {
    aiConfigDirtyRef.current = true;
    setAiEngineConfig(config);
  }, []);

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

        aiConfigDirtyRef.current = false;
        setAiEngineConfig(config);
        setIsAiEngineConfigLoaded(true);
      })
      .catch((error) => {
        console.error("[useAiEngineConfig] Failed to load AI engine config:", error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isAiEngineConfigLoaded || !aiConfigDirtyRef.current) {
      return;
    }

    const timer = setTimeout(() => {
      aiConfigDirtyRef.current = false;
      void setAiEngineConfigApi(aiEngineConfig).catch((error) => {
        console.error("[useAiEngineConfig] Failed to persist AI engine config:", error);
      });
    }, 250);

    return () => clearTimeout(timer);
  }, [aiEngineConfig, isAiEngineConfigLoaded]);

  return { aiEngineConfig, isAiEngineConfigLoaded, handleAiEngineConfigChange, handleValidateAiProvider };
}
