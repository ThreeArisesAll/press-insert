import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAiEngineConfig } from "../hooks/useAiEngineConfig";
import * as tauriApi from "../api";
import * as tauriEnvironment from "../utils/tauriEnvironment";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { AiEngineConfig } from "../types";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, getAiEngineConfig: vi.fn(), setAiEngineConfig: vi.fn(), validateAiProvider: vi.fn() };
});
vi.mock("../utils/tauriEnvironment");

const mockGetAiEngineConfig = vi.mocked(tauriApi.getAiEngineConfig);
const mockSetAiEngineConfig = vi.mocked(tauriApi.setAiEngineConfig);
const mockValidateAiProvider = vi.mocked(tauriApi.validateAiProvider);
const mockIsTauriEnvironment = vi.mocked(tauriEnvironment.checkTauriInternals);

function deferredSave() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

function configWithLanguage(language: string): AiEngineConfig {
  return {
    ...DEFAULT_AI_ENGINE_CONFIG,
    function_params: {
      ...DEFAULT_AI_ENGINE_CONFIG.function_params,
      translation: { ...DEFAULT_AI_ENGINE_CONFIG.function_params.translation, target_languages_priority: [language] },
    },
  };
}

describe("useAiEngineConfig", () => {
  beforeEach(() => {
    mockGetAiEngineConfig.mockResolvedValue(DEFAULT_AI_ENGINE_CONFIG);
    mockSetAiEngineConfig.mockResolvedValue();
    mockValidateAiProvider.mockResolvedValue({ ok: true, latency_ms: 100, error: null });
    mockIsTauriEnvironment.mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("should start with default AI engine config", () => {
    const { result } = renderHook(() => useAiEngineConfig());
    expect(result.current.aiEngineConfig).toEqual(DEFAULT_AI_ENGINE_CONFIG);
  });

  it("should load config from Tauri API in Tauri environment", async () => {
    const customConfig = {
      ...DEFAULT_AI_ENGINE_CONFIG,
      providers: [
        {
          id: "test-provider",
          name: "Test Provider",
          provider_type: "openai" as const,
          api_base_url: "https://api.openai.com/v1",
          api_key: "test-key",
          model: "gpt-4",
          max_tokens: 1000,
          temperature: 0.7,
          timeout_ms: 30000,
        },
      ],
    };
    mockGetAiEngineConfig.mockResolvedValue(customConfig);

    const { result } = renderHook(() => useAiEngineConfig());

    await waitFor(() => {
      expect(result.current.aiEngineConfig).toEqual(customConfig);
    });
  });

  it("does not persist the hydrated config before the user changes it", async () => {
    const customConfig = {
      ...DEFAULT_AI_ENGINE_CONFIG,
      providers: [
        {
          id: "persisted-provider",
          name: "Persisted Provider",
          provider_type: "openai" as const,
          api_base_url: "https://api.openai.com/v1",
          api_key: "persisted-key",
          model: "gpt-4",
          max_tokens: 1000,
          temperature: 0.7,
          timeout_ms: 30000,
        },
      ],
    };
    mockGetAiEngineConfig.mockResolvedValue(customConfig);

    const { result } = renderHook(() => useAiEngineConfig());

    await waitFor(() => {
      expect(result.current.aiEngineConfig).toEqual(customConfig);
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(mockSetAiEngineConfig).not.toHaveBeenCalled();
  });

  it("does not allow a failed load to turn the default config into a pending save", async () => {
    mockGetAiEngineConfig.mockRejectedValueOnce(new Error("load failed"));
    const { result } = renderHook(() => useAiEngineConfig());
    await waitFor(() => expect(result.current.aiConfigPersistence.error).toBe("load failed"));
    expect(result.current.isAiEngineConfigLoaded).toBe(false);
    act(() => result.current.handleAiEngineConfigChange(configWithLanguage("fr")));
    expect(result.current.aiEngineConfig).toEqual(DEFAULT_AI_ENGINE_CONFIG);
    expect(mockSetAiEngineConfig).not.toHaveBeenCalled();

    const loaded = configWithLanguage("ja");
    mockGetAiEngineConfig.mockResolvedValueOnce(loaded);
    await act(async () => result.current.aiConfigPersistence.retry());
    expect(result.current.isAiEngineConfigLoaded).toBe(true);
    expect(result.current.aiEngineConfig).toEqual(loaded);
    expect(result.current.aiConfigPersistence.status).toBe("saved");
    expect(mockSetAiEngineConfig).not.toHaveBeenCalled();
  });

  it("should update config locally when handleAiEngineConfigChange is called", async () => {
    const { result } = renderHook(() => useAiEngineConfig());
    await waitFor(() => expect(result.current.isAiEngineConfigLoaded).toBe(true));

    const updatedConfig = {
      ...DEFAULT_AI_ENGINE_CONFIG,
      providers: [
        {
          id: "updated-provider",
          name: "Updated Provider",
          provider_type: "anthropic" as const,
          api_base_url: "https://api.anthropic.com/v1",
          api_key: "updated-key",
          model: "claude-3-opus",
          max_tokens: 2000,
          temperature: 0.5,
          timeout_ms: 60000,
        },
      ],
    };

    act(() => {
      result.current.handleAiEngineConfigChange(updatedConfig);
    });

    expect(result.current.aiEngineConfig).toEqual(updatedConfig);
  });

  it("should save config to Tauri API after debounce period", async () => {
    const { result } = renderHook(() => useAiEngineConfig());

    // Wait for initial hydration
    await waitFor(() => {
      expect(mockGetAiEngineConfig).toHaveBeenCalled();
    });

    const newConfig = {
      ...DEFAULT_AI_ENGINE_CONFIG,
      function_params: {
        ...DEFAULT_AI_ENGINE_CONFIG.function_params,
        translation: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.translation,
          target_languages_priority: ["fr", "de", "es"],
        },
      },
    };

    act(() => {
      result.current.handleAiEngineConfigChange(newConfig);
    });

    expect(mockSetAiEngineConfig).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 300));

    await waitFor(() => {
      expect(mockSetAiEngineConfig).toHaveBeenCalledWith(newConfig);
    });
  });

  it("should cancel pending save when component unmounts", async () => {
    const { result, unmount } = renderHook(() => useAiEngineConfig());

    await waitFor(() => {
      expect(mockGetAiEngineConfig).toHaveBeenCalled();
    });

    act(() => {
      result.current.handleAiEngineConfigChange(DEFAULT_AI_ENGINE_CONFIG);
    });

    unmount();

    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(mockSetAiEngineConfig).not.toHaveBeenCalled();
  });

  it("keeps the latest draft unconfirmed until its own save succeeds and serializes writes", async () => {
    const firstSave = deferredSave();
    const latestSave = deferredSave();
    mockSetAiEngineConfig.mockReturnValueOnce(firstSave.promise).mockReturnValueOnce(latestSave.promise);
    const { result } = renderHook(() => useAiEngineConfig());
    await waitFor(() => expect(result.current.isAiEngineConfigLoaded).toBe(true));
    vi.useFakeTimers();

    const first = configWithLanguage("fr");
    const latest = configWithLanguage("ja");
    act(() => result.current.handleAiEngineConfigChange(first));
    expect(result.current.aiConfigPersistence.status).toBe("pending");
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(result.current.aiConfigPersistence.status).toBe("saving");
    act(() => result.current.handleAiEngineConfigChange(latest));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(mockSetAiEngineConfig).toHaveBeenCalledTimes(1);
    expect(result.current.aiConfigPersistence.status).toBe("pending");

    await act(async () => firstSave.resolve());
    expect(mockSetAiEngineConfig.mock.calls.map(([config]) => config)).toEqual([first, latest]);
    expect(result.current.aiEngineConfig).toEqual(latest);
    expect(result.current.aiConfigPersistence.status).toBe("saving");
    await act(async () => latestSave.resolve());
    expect(result.current.aiConfigPersistence.status).toBe("saved");
    expect(result.current.aiConfigPersistence.error).toBeNull();
  });

  it("retains failed drafts and retries without requiring another edit", async () => {
    mockSetAiEngineConfig.mockRejectedValueOnce({ kind: "Io", message: "disk unavailable" });
    const { result } = renderHook(() => useAiEngineConfig());
    await waitFor(() => expect(result.current.isAiEngineConfigLoaded).toBe(true));
    vi.useFakeTimers();
    const draft = configWithLanguage("fr");
    act(() => result.current.handleAiEngineConfigChange(draft));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(result.current.aiEngineConfig).toEqual(draft);
    expect(result.current.aiConfigPersistence.status).toBe("error");
    expect(result.current.aiConfigPersistence.error).toBe("disk unavailable");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(mockSetAiEngineConfig).toHaveBeenCalledTimes(1);

    await act(async () => result.current.aiConfigPersistence.retry());
    expect(mockSetAiEngineConfig.mock.calls.map(([config]) => config)).toEqual([draft, draft]);
    expect(result.current.aiConfigPersistence.status).toBe("saved");
    expect(result.current.aiConfigPersistence.error).toBeNull();
  });

  it("coalesces queued drafts superseded while an older save is running", async () => {
    const firstSave = deferredSave();
    mockSetAiEngineConfig.mockReturnValueOnce(firstSave.promise);
    const { result } = renderHook(() => useAiEngineConfig());
    await waitFor(() => expect(result.current.isAiEngineConfigLoaded).toBe(true));
    vi.useFakeTimers();
    const first = configWithLanguage("fr");
    const middle = configWithLanguage("de");
    const latest = configWithLanguage("ja");
    act(() => result.current.handleAiEngineConfigChange(first));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    act(() => result.current.handleAiEngineConfigChange(middle));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    act(() => result.current.handleAiEngineConfigChange(latest));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    await act(async () => firstSave.resolve());

    expect(mockSetAiEngineConfig.mock.calls.map(([config]) => config)).toEqual([first, latest]);
    expect(result.current.aiConfigPersistence.status).toBe("saved");
  });

  it("does not send queued saves after unmount", async () => {
    const firstSave = deferredSave();
    mockSetAiEngineConfig.mockReturnValueOnce(firstSave.promise);
    const { result, unmount } = renderHook(() => useAiEngineConfig());
    await waitFor(() => expect(result.current.isAiEngineConfigLoaded).toBe(true));
    vi.useFakeTimers();
    act(() => result.current.handleAiEngineConfigChange(configWithLanguage("fr")));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    act(() => result.current.handleAiEngineConfigChange(configWithLanguage("ja")));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    unmount();
    await act(async () => firstSave.resolve());
    expect(mockSetAiEngineConfig).toHaveBeenCalledTimes(1);
  });

  it("should call validateAiProvider correctly", async () => {
    const { result } = renderHook(() => useAiEngineConfig());

    const testProvider = {
      id: "validate-provider",
      name: "Validate Provider",
      provider_type: "openrouter" as const,
      api_base_url: "https://openrouter.ai/api/v1",
      api_key: "validate-key",
      model: "anthropic/claude-3-opus",
      max_tokens: 4000,
      temperature: 0.8,
      timeout_ms: 30000,
    };

    let validationResult;
    await act(async () => {
      validationResult = await result.current.handleValidateAiProvider(testProvider);
    });

    expect(mockValidateAiProvider).toHaveBeenCalledWith({
      provider_type: "openrouter",
      api_base_url: "https://openrouter.ai/api/v1",
      api_key: "validate-key",
      model: "anthropic/claude-3-opus",
      max_tokens: 4000,
      temperature: 0.8,
      timeout_ms: 30000,
      instance_id: "validate-provider",
    });
    expect(validationResult).toEqual({ ok: true, latency_ms: 100, error: null });
  });
});
