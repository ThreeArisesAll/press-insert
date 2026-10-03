import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAiEngineConfig as getAiEngineConfigApi,
  setAiEngineConfig as setAiEngineConfigApi,
  validateAiProvider as validateAiProviderApi,
  toTaskProviderConfig,
} from "../api";
import type { AiEngineConfig, AiEngineConfigPersistence, AiProviderConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import { errorMessage } from "../utils/errors";
interface UseAiEngineConfigResult {
  aiEngineConfig: AiEngineConfig;
  isAiEngineConfigLoaded: boolean;
  aiConfigPersistence: AiEngineConfigPersistence;
  handleAiEngineConfigChange: (config: AiEngineConfig) => void;
  handleValidateAiProvider: (provider: AiProviderConfig) => ReturnType<typeof validateAiProviderApi>;
}

export function useAiEngineConfig(): UseAiEngineConfigResult {
  const [aiEngineConfig, setAiEngineConfig] = useState<AiEngineConfig>(DEFAULT_AI_ENGINE_CONFIG);
  const [isAiEngineConfigLoaded, setIsAiEngineConfigLoaded] = useState(false);
  const [persistence, setPersistence] = useState<Omit<AiEngineConfigPersistence, "retry">>({
    status: "loading",
    error: null,
  });
  const mountedRef = useRef(false);
  const loadedRef = useRef(false);
  const draftRef = useRef(DEFAULT_AI_ENGINE_CONFIG);
  const editRevisionRef = useRef(0);
  const savedRevisionRef = useRef(0);
  const loadIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef(Promise.resolve());
  const queuedRevisionsRef = useRef(new Set<number>());

  const load = useCallback(async () => {
    const loadId = ++loadIdRef.current;
    setPersistence({ status: "loading", error: null });
    try {
      const config = await getAiEngineConfigApi();
      if (!mountedRef.current || loadId !== loadIdRef.current) return;
      draftRef.current = config;
      loadedRef.current = true;
      setAiEngineConfig(config);
      setIsAiEngineConfigLoaded(true);
      setPersistence({ status: "saved", error: null });
    } catch (error) {
      if (mountedRef.current && loadId === loadIdRef.current)
        setPersistence({ status: "error", error: errorMessage(error) });
    }
  }, []);

  const save = useCallback((config: AiEngineConfig, revision: number) => {
    if (queuedRevisionsRef.current.has(revision)) return;
    queuedRevisionsRef.current.add(revision);
    saveQueueRef.current = saveQueueRef.current.then(async () => {
      try {
        if (!mountedRef.current || revision !== editRevisionRef.current || revision <= savedRevisionRef.current) return;
        setPersistence({ status: "saving", error: null });
        await setAiEngineConfigApi(config);
        savedRevisionRef.current = revision;
        if (mountedRef.current)
          setPersistence({ status: revision === editRevisionRef.current ? "saved" : "pending", error: null });
      } catch (error) {
        if (mountedRef.current) setPersistence({ status: "error", error: errorMessage(error) });
      } finally {
        queuedRevisionsRef.current.delete(revision);
      }
    });
  }, []);

  const handleAiEngineConfigChange = useCallback(
    (config: AiEngineConfig) => {
      if (!loadedRef.current || config === draftRef.current) return;
      draftRef.current = config;
      const revision = ++editRevisionRef.current;
      setAiEngineConfig(config);
      setPersistence({ status: "pending", error: null });
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        save(config, revision);
      }, 250);
    },
    [save],
  );

  const retry = useCallback(() => {
    if (!loadedRef.current) {
      void load();
    } else if (editRevisionRef.current > savedRevisionRef.current) {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      save(draftRef.current, editRevisionRef.current);
    }
  }, [load, save]);

  const handleValidateAiProvider = useCallback(
    (provider: AiProviderConfig) => validateAiProviderApi(toTaskProviderConfig(provider)),
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      ++loadIdRef.current;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [load]);

  return {
    aiEngineConfig,
    isAiEngineConfigLoaded,
    aiConfigPersistence: { ...persistence, retry },
    handleAiEngineConfigChange,
    handleValidateAiProvider,
  };
}
