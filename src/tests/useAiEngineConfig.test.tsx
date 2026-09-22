import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAiEngineConfig } from "../hooks/useAiEngineConfig";
import * as tauriApi from "../api";
import * as tauriEnvironment from "../utils/tauriEnvironment";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, getAiEngineConfig: vi.fn(), setAiEngineConfig: vi.fn(), validateAiProvider: vi.fn() };
});
vi.mock("../utils/tauriEnvironment");

const mockGetAiEngineConfig = vi.mocked(tauriApi.getAiEngineConfig);
const mockSetAiEngineConfig = vi.mocked(tauriApi.setAiEngineConfig);
const mockValidateAiProvider = vi.mocked(tauriApi.validateAiProvider);
const mockIsTauriEnvironment = vi.mocked(tauriEnvironment.checkTauriInternals);

describe("useAiEngineConfig", () => {
  beforeEach(() => {
    mockGetAiEngineConfig.mockResolvedValue(DEFAULT_AI_ENGINE_CONFIG);
    mockSetAiEngineConfig.mockResolvedValue();
    mockValidateAiProvider.mockResolvedValue({ ok: true, latency_ms: 100, error: null });
    mockIsTauriEnvironment.mockReturnValue(true);
  });

  afterEach(() => {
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
    const loadError = new Error("load failed");
    mockGetAiEngineConfig.mockRejectedValue(loadError);
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { result } = renderHook(() => useAiEngineConfig());

      await waitFor(() => {
        expect(consoleSpy).toHaveBeenCalledWith("[useAiEngineConfig] Failed to load AI engine config:", loadError);
      });
      expect(result.current.isAiEngineConfigLoaded).toBe(false);

      act(() => result.current.handleAiEngineConfigChange(DEFAULT_AI_ENGINE_CONFIG));
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(mockSetAiEngineConfig).not.toHaveBeenCalled();
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("should update config locally when handleAiEngineConfigChange is called", async () => {
    const { result } = renderHook(() => useAiEngineConfig());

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
