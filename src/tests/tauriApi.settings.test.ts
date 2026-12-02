import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAiEngineConfig, setAiEngineConfig, setSetting, updateSettings } from "../api";
import { mockSettings } from "../api/_mocks";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));
vi.mock("../utils/tauriEnvironment", () => ({ checkTauriInternals: () => true }));

describe("tauri API settings wrapper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends only preference edits and returns the native accepted snapshot", async () => {
    const accepted = { prefs: { ...mockSettings, launchAtLogin: true }, revision: 3 };
    mockInvoke.mockResolvedValueOnce(accepted);
    await expect(updateSettings({ launchAtLogin: true, startMinimized: false })).resolves.toEqual(accepted);
    expect(mockInvoke).toHaveBeenCalledWith("update_settings", {
      changes: { launchAtLogin: true, startMinimized: false },
    });
  });

  it("rejects voice preference edits without invoking", async () => {
    await expect(updateSettings({ activeLlmProvider: "openai", historyMaxEntries: null })).rejects.toThrow("开发中");
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("sends set_setting payload under input wrapper", async () => {
    mockInvoke.mockResolvedValue(undefined);

    await setSetting("window_behavior", "normal");

    expect(mockInvoke).toHaveBeenCalledWith("set_setting", { input: { key: "window_behavior", value: "normal" } });
  });

  it("hydrates missing TikTok Script config fields from defaults", async () => {
    mockInvoke.mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        providers: [],
        bindings: { translation: { instance_id: "provider-1" } },
        function_params: { translation: { target_languages_priority: ["fr"], system_prompt_override: null } },
        custom_functions: [],
      }),
    );

    await expect(getAiEngineConfig()).resolves.toEqual({
      ...DEFAULT_AI_ENGINE_CONFIG,
      bindings: { ...DEFAULT_AI_ENGINE_CONFIG.bindings, translation: { instance_id: "provider-1" } },
      function_params: {
        ...DEFAULT_AI_ENGINE_CONFIG.function_params,
        translation: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.translation,
          target_languages_priority: ["fr"],
          system_prompt_override: null,
        },
      },
      providers: [],
      custom_functions: [],
      version: 1,
    });
  });

  it("hydrates missing X Post config fields from defaults", async () => {
    mockInvoke.mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        providers: [],
        bindings: { translation: { instance_id: "provider-1" } },
        function_params: { writing_improve: { tone: "formal", system_prompt_override: null } },
        custom_functions: [],
      }),
    );

    await expect(getAiEngineConfig()).resolves.toEqual({
      ...DEFAULT_AI_ENGINE_CONFIG,
      bindings: { ...DEFAULT_AI_ENGINE_CONFIG.bindings, translation: { instance_id: "provider-1" } },
      function_params: {
        ...DEFAULT_AI_ENGINE_CONFIG.function_params,
        writing_improve: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.writing_improve,
          tone: "formal",
          system_prompt_override: null,
        },
      },
      providers: [],
      custom_functions: [],
      version: 1,
    });
  });

  it("hydrates partial X Post params from defaults", async () => {
    mockInvoke.mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        providers: [],
        bindings: {},
        function_params: { x_post: { tone: "casual" } },
        custom_functions: [],
      }),
    );

    await expect(getAiEngineConfig()).resolves.toEqual({
      ...DEFAULT_AI_ENGINE_CONFIG,
      function_params: {
        ...DEFAULT_AI_ENGINE_CONFIG.function_params,
        x_post: { ...DEFAULT_AI_ENGINE_CONFIG.function_params.x_post, tone: "casual" },
      },
      providers: [],
      custom_functions: [],
      version: 1,
    });
  });

  it("hydrates null built-in bindings back to default objects", async () => {
    mockInvoke.mockResolvedValueOnce(
      JSON.stringify({
        version: 1,
        providers: [],
        bindings: { translation: null, x_post: null },
        function_params: {},
        custom_functions: [],
      }),
    );

    await expect(getAiEngineConfig()).resolves.toEqual({
      ...DEFAULT_AI_ENGINE_CONFIG,
      bindings: { ...DEFAULT_AI_ENGINE_CONFIG.bindings },
      providers: [],
      custom_functions: [],
      version: 1,
    });
  });

  it("persists AI engine config through the dedicated Tauri command", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await setAiEngineConfig(DEFAULT_AI_ENGINE_CONFIG);

    expect(mockInvoke).toHaveBeenCalledWith("set_ai_engine_config", {
      input: { raw_json: JSON.stringify(DEFAULT_AI_ENGINE_CONFIG) },
    });
  });
});
