import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "./testUtils";
import { useAiTaskRunner } from "../components/AiActions/useAiTaskRunner";
import { DEFAULT_AI_ENGINE_CONFIG, type AiEngineConfig } from "../types/ai";
import type { BuiltinAiMenuOption } from "../components/AiActions/types";
import { createContent } from "./helpers/contentFactory";
import { EVENT_AI_COMPLETED, EVENT_AI_FAILED } from "../constants/tauriEvents";

type AiEventHandler = (event: { payload: Record<string, unknown> }) => void;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, AiEventHandler>(),
  start: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, callback: AiEventHandler) => {
    mocks.handlers.set(name, callback);
    return () => mocks.handlers.delete(name);
  },
}));

vi.mock("../api", () => ({
  startAiTask: (...args: unknown[]) => mocks.start(...args),
  cancelAiTask: (...args: unknown[]) => mocks.cancel(...args),
  toTaskProviderConfig: (provider: unknown) => provider,
}));

const option: BuiltinAiMenuOption = {
  id: "writing_improve",
  kind: "builtin",
  functionType: "writing_improve",
  label: "Improve",
  icon: () => null,
  iconTestId: "test",
};

function setup() {
  const config: AiEngineConfig = {
    ...DEFAULT_AI_ENGINE_CONFIG,
    providers: [
      {
        id: "local",
        name: "local",
        provider_type: "custom",
        api_base_url: "http://127.0.0.1",
        api_key: "",
        model: "test",
        max_tokens: 100,
        temperature: 0.5,
        timeout_ms: 1000,
      },
    ],
    bindings: {
      ...DEFAULT_AI_ENGINE_CONFIG.bindings,
      writing_improve: { instance_id: "local" },
    },
  };

  return renderHook(() =>
    useAiTaskRunner({
      content: createContent({ text_value: "hello" }),
      aiEngineConfig: config,
      menuOptions: [option],
      activeMenuOption: option,
      openPanelForOption: vi.fn(),
    }),
  );
}

async function mountAndFlushListeners() {
  const rendered = setup();
  await act(async () => {
    await Promise.resolve();
  });
  return rendered;
}

describe("useAiTaskRunner", () => {
  beforeEach(() => {
    mocks.handlers.clear();
    mocks.start.mockReset();
    mocks.cancel.mockReset();
    mocks.cancel.mockResolvedValue(undefined);
    Object.assign(window, { __TAURI_INTERNALS__: {} });
  });

  afterEach(cleanup);

  it("registers the task id before the start IPC call", async () => {
    const { result } = await mountAndFlushListeners();
    mocks.start.mockImplementation(async (input: { task_id: string }) => ({ task_id: input.task_id }));

    await act(async () => {
      await result.current.runAiTask(option);
    });

    expect(mocks.start).toHaveBeenCalledTimes(1);
    const input = mocks.start.mock.calls[0][0] as { task_id: string };
    expect(input.task_id).toMatch(/^ai-fe-/);
    expect(result.current.activeTaskId).toBe(input.task_id);
  });

  it("consumes a completed event that arrives before the start IPC reply", async () => {
    const { result } = await mountAndFlushListeners();
    mocks.start.mockImplementation(async (input: { task_id: string }) => {
      mocks.handlers.get(EVENT_AI_COMPLETED)?.({
        payload: { task_id: input.task_id, result_text: "done" },
      });
      return { task_id: input.task_id };
    });

    await act(async () => {
      await result.current.runAiTask(option);
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.activeTaskId).toBeNull();
    expect(result.current.streamResult).toBe("done");
    expect(result.current.errorState).toBeNull();
  });

  it("consumes a failed event that arrives before the start IPC reply and allows a retry", async () => {
    const { result } = await mountAndFlushListeners();
    mocks.start.mockImplementation(async (input: { task_id: string }) => {
      mocks.handlers.get(EVENT_AI_FAILED)?.({
        payload: { task_id: input.task_id, code: "request", message: "immediate failure" },
      });
      return { task_id: input.task_id };
    });

    await act(async () => {
      await result.current.runAiTask(option);
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.activeTaskId).toBeNull();
    expect(result.current.errorState?.code).toBe("request");

    await act(async () => {
      await result.current.runAiTask(option, { bypassTriggerInterval: true });
    });
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });

  it("still applies a terminal event that arrives after the start IPC reply", async () => {
    const { result } = await mountAndFlushListeners();
    mocks.start.mockImplementation(async (input: { task_id: string }) => ({ task_id: input.task_id }));

    await act(async () => {
      await result.current.runAiTask(option);
    });

    const input = mocks.start.mock.calls[0][0] as { task_id: string };
    expect(result.current.isStreaming).toBe(true);

    act(() => {
      mocks.handlers.get(EVENT_AI_COMPLETED)?.({
        payload: { task_id: input.task_id, result_text: "late done" },
      });
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.activeTaskId).toBeNull();
    expect(result.current.streamResult).toBe("late done");
  });
});
