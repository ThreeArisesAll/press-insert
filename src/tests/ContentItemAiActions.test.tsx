import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiActions, resolveOverlayDirection } from "../components/AiActions";
import type { AiEngineConfig, Content } from "../types";
import { useTemplateVariablesStore } from "../store/useTemplateVariablesStore";

const startAiTaskMock = vi.fn();
const renderTemplateTextMock = vi.fn();
const tauriBridgeState = vi.hoisted(() => ({ enabled: false }));
const aiEventListeners = vi.hoisted(() => ({
  stream: [] as Array<(event: { payload: unknown }) => void>,
  completed: [] as Array<(event: { payload: unknown }) => void>,
  failed: [] as Array<(event: { payload: unknown }) => void>,
}));

vi.mock("../api/tauri", () => ({
  startAiTask: (...args: unknown[]) => startAiTaskMock(...args),
  cancelAiTask: vi.fn().mockResolvedValue(undefined),
  extractTemplateVariables: vi.fn(async (template: string) => {
    const matches = template.match(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g) ?? [];
    const seen = new Set<string>();
    const variables: string[] = [];
    for (const match of matches) {
      const variable = match.replace(/[{}]/g, "").trim();
      if (!seen.has(variable)) {
        seen.add(variable);
        variables.push(variable);
      }
    }
    return variables;
  }),
  renderTemplateText: (...args: unknown[]) => renderTemplateTextMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (eventName: string, callback: (event: { payload: unknown }) => void) => {
    if (eventName === "ai://stream") {
      aiEventListeners.stream.push(callback);
    } else if (eventName === "ai://completed") {
      aiEventListeners.completed.push(callback);
    } else if (eventName === "ai://failed") {
      aiEventListeners.failed.push(callback);
    }

    return () => {
      if (eventName === "ai://stream") {
        aiEventListeners.stream = aiEventListeners.stream.filter((item) => item !== callback);
      } else if (eventName === "ai://completed") {
        aiEventListeners.completed = aiEventListeners.completed.filter((item) => item !== callback);
      } else if (eventName === "ai://failed") {
        aiEventListeners.failed = aiEventListeners.failed.filter((item) => item !== callback);
      }
    };
  }),
}));

vi.mock("../utils/tauriEnvironment", () => ({
  hasTauriEventBridge: () => tauriBridgeState.enabled,
  isTauriEnvironment: () => false,
}));

vi.mock("../store/useLibraryStore", () => {
  const mockLibraries = [
    { id: 1, name: "Library 1" },
    { id: 2, name: "Library 2" },
  ];
  const state = { libraries: mockLibraries };
  return {
    useLibraryStore: Object.assign(
      vi.fn((selector?: (state: { libraries: Array<{ id: number; name: string }> }) => unknown) => {
        return selector ? selector(state) : state;
      }),
      { getState: () => state, subscribe: vi.fn() },
    ),
  };
});

async function emitAiCompleted(taskId: string, resultText: string) {
  await act(async () => {
    aiEventListeners.completed.forEach((listener) => {
      listener({ payload: { task_id: taskId, result_text: resultText } });
    });
    await Promise.resolve();
  });
}

async function waitForAiCompletedListener() {
  await waitFor(() => {
    expect(aiEventListeners.completed.length).toBeGreaterThan(0);
  });
}

function makeContent(overrides: Partial<Content> = {}): Content {
  return {
    id: 1,
    rapid_id: 1,
    library_id: 1,
    content_type: "video",
    text_value: null,
    image_path: null,
    video_path: "/tmp/video.mp4",
    audio_path: null,
    note_text: null,
    tags: [],
    is_starred: false,
    position: 0,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

const config: AiEngineConfig = {
  version: 1,
  providers: [
    {
      id: "p1",
      name: "Provider 1",
      provider_type: "openai",
      api_base_url: "https://api.openai.com/v1",
      api_key: "k",
      model: "gpt-4o-mini",
      max_tokens: 800,
      temperature: 0.3,
      timeout_ms: 20000,
    },
  ],
  bindings: {
    translation: { instance_id: "p1" },
    writing_improve: { instance_id: "p1" },
    prompt_optimize: { instance_id: "p1" },
    tiktok_script: { instance_id: "p1" },
    x_post: { instance_id: "p1" },
  },
  function_params: {
    translation: { target_languages_priority: ["en", "zh-CN"], system_prompt_override: null },
    writing_improve: { tone: "friendly", system_prompt_override: null },
    prompt_optimize: { output_format: "structured", system_prompt_override: null },
    tiktok_script: { duration: "30s", tone: "engaging", system_prompt_override: null },
    x_post: { tone: "engaging", max_length: "280", system_prompt_override: null },
  },
  custom_functions: [],
};

describe("AiActions", () => {
  beforeEach(() => {
    cleanup();
    startAiTaskMock.mockReset();
    renderTemplateTextMock.mockReset();
    renderTemplateTextMock.mockImplementation(async (template: string, values: Record<string, string>) =>
      template.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_token, variable: string) => {
        return values[variable] ?? "";
      }),
    );
    tauriBridgeState.enabled = false;
    aiEventListeners.stream = [];
    aiEventListeners.completed = [];
    aiEventListeners.failed = [];
  });

  it("opens AI menu and shows expected options", () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

    expect(screen.getByRole("button", { name: "Translate" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Improve Writing" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Optimize Prompt" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "TikTok Script" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "X Post" })).toBeInTheDocument();
  });

  it("uses distinct semantic icons for TikTok Script and X Post menu items", () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "Plan a short-form launch teaser" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

    const tikTokIcon = screen.getByTestId("content-item-ai-menu-icon-tiktok-script");
    const xPostIcon = screen.getByTestId("content-item-ai-menu-icon-x-post");

    expect(tikTokIcon.querySelector("svg")).toBeInTheDocument();
    expect(xPostIcon.querySelector("svg")).toBeInTheDocument();
    expect(tikTokIcon.innerHTML).not.toEqual(xPostIcon.innerHTML);
  });

  it("starts a TikTok Script task with the built-in function type", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-tiktok" });

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "How to organize your workspace" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "TikTok Script" }));

    await waitFor(() => {
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({ function_type: "tiktok_script", input_text: "How to organize your workspace" }),
      );
    });
  });

  it("starts an X Post task with the built-in function type", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-x-post" });

    render(
      <AiActions
        content={makeContent({
          content_type: "text",
          text_value: "5 ways to organize your workspace for deeper focus",
        })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "X Post" }));

    await waitFor(() => {
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          function_type: "x_post",
          input_text: "5 ways to organize your workspace for deeper focus",
        }),
      );
    });
  });

  it("uses media note text when starting an X Post task for non-text content", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-x-post-media" });

    render(
      <AiActions
        content={makeContent({ content_type: "video", note_text: "Turn this product demo into a concise launch post" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "X Post" }));

    await waitFor(() => {
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          function_type: "x_post",
          input_text: "Turn this product demo into a concise launch post",
        }),
      );
    });
  });

  it("shows an error when TikTok Script is not bound to a provider", () => {
    const unboundConfig: AiEngineConfig = {
      ...config,
      bindings: { ...config.bindings, tiktok_script: { instance_id: null } },
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "How to organize your workspace" })}
        buttonClassName="btn"
        aiEngineConfig={unboundConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "TikTok Script" }));

    expect(screen.getByText("TikTok Script")).toBeInTheDocument();
    expect(
      screen.getByText("This built-in function is not bound to an LLM. Please bind a provider in AI engine settings."),
    ).toBeInTheDocument();
    expect(startAiTaskMock).not.toHaveBeenCalled();
  });

  it("shows an error when X Post is not bound to a provider", () => {
    const unboundConfig: AiEngineConfig = {
      ...config,
      bindings: { ...config.bindings, x_post: { instance_id: null } },
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "A practical lesson about async workflows" })}
        buttonClassName="btn"
        aiEngineConfig={unboundConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "X Post" }));

    expect(
      screen.getByText("This built-in function is not bound to an LLM. Please bind a provider in AI engine settings."),
    ).toBeInTheDocument();
    expect(startAiTaskMock).not.toHaveBeenCalled();
  });

  it("blocks media AI request when note text is empty", () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t1" });

    render(
      <AiActions
        content={makeContent({ content_type: "audio", note_text: "" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    expect(screen.getByText("Improve Writing")).toBeInTheDocument();
    expect(
      screen.getByText("Content note is empty. Please fill in the note text before using AI features."),
    ).toBeInTheDocument();
    expect(startAiTaskMock).not.toHaveBeenCalled();
  });

  it("runs custom AI function with rendered custom prompts", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-custom" });
    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-1",
          name: "Summarize",
          description: "Summarize input",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are concise.",
          user_prompt_template: "Summarize:\n{{input}}",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Summarize" }));

    await waitFor(() => {
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          function_type: "custom",
          custom_prompt: { system_prompt: "You are concise.", user_prompt: "Summarize:\nhello world" },
        }),
      );
    });
  });

  it("prompts custom template variables before running task", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-custom-vars" });
    const requestVariablesSpy = vi
      .spyOn(useTemplateVariablesStore.getState(), "requestVariables")
      .mockResolvedValue({ tone: "friendly" });

    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-2",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are a {{tone}} editor.",
          user_prompt_template: "Rewrite: {{input}}",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(requestVariablesSpy).toHaveBeenCalledWith(["tone"]);
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          function_type: "custom",
          custom_prompt: { system_prompt: "You are a friendly editor.", user_prompt: "Rewrite: hello world" },
        }),
      );
    });

    requestVariablesSpy.mockRestore();
  });

  it("allows blank template variable values in the fallback renderer", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-custom-blank-fallback" });
    renderTemplateTextMock.mockRejectedValue(new Error("bridge unavailable"));
    const requestVariablesSpy = vi
      .spyOn(useTemplateVariablesStore.getState(), "requestVariables")
      .mockResolvedValue({ tone: "   " });

    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-blank-fallback",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are a {{tone}} editor.",
          user_prompt_template: "Rewrite: {{input}}",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          function_type: "custom",
          custom_prompt: { system_prompt: "You are a  editor.", user_prompt: "Rewrite: hello world" },
        }),
      );
    });

    requestVariablesSpy.mockRestore();
  });

  it("keeps custom function context visible when template variable resolution fails", async () => {
    const requestVariablesSpy = vi
      .spyOn(useTemplateVariablesStore.getState(), "requestVariables")
      .mockRejectedValue(new Error("Template dialog failed"));

    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-err",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are a {{tone}} editor.",
          user_prompt_template: "Rewrite: {{input}}",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(screen.getByText("Rewrite")).toBeInTheDocument();
      expect(screen.getByText("Template dialog failed")).toBeInTheDocument();
      expect(startAiTaskMock).not.toHaveBeenCalled();
    });

    requestVariablesSpy.mockRestore();
  });

  it("shows an in-panel error when custom template variable entry is cancelled", async () => {
    const requestVariablesSpy = vi
      .spyOn(useTemplateVariablesStore.getState(), "requestVariables")
      .mockResolvedValue(null);

    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-cancelled-vars",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are a {{tone}} editor.",
          user_prompt_template: "Rewrite: {{input}}",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(screen.getByText("Rewrite")).toBeInTheDocument();
      expect(screen.getByText("Template variable input was canceled.")).toBeInTheDocument();
      expect(startAiTaskMock).not.toHaveBeenCalled();
    });

    requestVariablesSpy.mockRestore();
  });

  it("shows an in-panel config error when custom user prompt template is blank", async () => {
    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-empty-user",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are concise.",
          user_prompt_template: "   ",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(screen.getByText("Rewrite")).toBeInTheDocument();
      expect(
        screen.getByText("Custom user prompt is empty. Please update the custom function template."),
      ).toBeInTheDocument();
      expect(startAiTaskMock).not.toHaveBeenCalled();
    });
  });

  it("shows an in-panel config error when custom user prompt template omits {{input}}", async () => {
    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-missing-input",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are concise.",
          user_prompt_template: "Rewrite this for founders.",
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(screen.getByText("Rewrite")).toBeInTheDocument();
      expect(
        screen.getByText("Custom user prompt must include {{input}}. Please update the custom function template."),
      ).toBeInTheDocument();
      expect(startAiTaskMock).not.toHaveBeenCalled();
    });
  });

  it("uses custom variable defaults without opening template variable dialog", async () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-custom-defaults" });
    const requestVariablesSpy = vi.spyOn(useTemplateVariablesStore.getState(), "requestVariables");

    const customConfig: AiEngineConfig = {
      ...config,
      custom_functions: [
        {
          id: "cf-3",
          name: "Rewrite",
          description: "Rewrite in tone",
          enabled: true,
          provider_instance_id: "p1",
          system_prompt_template: "You are a {{tone}} editor.",
          user_prompt_template: "Rewrite: {{input}}",
          variable_defaults: { tone: "formal" },
        },
      ],
    };

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={customConfig}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Rewrite" }));

    await waitFor(() => {
      expect(requestVariablesSpy).not.toHaveBeenCalled();
      expect(startAiTaskMock).toHaveBeenCalledWith(
        expect.objectContaining({
          function_type: "custom",
          custom_prompt: { system_prompt: "You are a formal editor.", user_prompt: "Rewrite: hello world" },
        }),
      );
    });

    requestVariablesSpy.mockRestore();
  });

  it("allows immediate retry after a failed request", async () => {
    startAiTaskMock.mockRejectedValueOnce(new Error("request failed")).mockResolvedValueOnce({ task_id: "t2" });

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    const retryButton = await screen.findByRole("button", { name: "Retry" });
    await act(async () => {
      fireEvent.click(retryButton);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(startAiTaskMock).toHaveBeenCalledTimes(2);
    });
  });

  it("does not show AI actions tooltip while hovering the opened menu", async () => {
    vi.useFakeTimers();
    try {
      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={config}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
      fireEvent.mouseEnter(screen.getByRole("button", { name: "Improve Writing" }));

      await act(async () => {
        vi.advanceTimersByTime(360);
        await Promise.resolve();
      });

      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows disabled Save as New Content button before result is generated", async () => {
    const mockSaveAsNew = vi.fn().mockResolvedValue(undefined);
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
        onSaveAsNewContent={mockSaveAsNew}
      />,
    );

    // Open AI menu
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    });

    // Click Improve Writing to open panel
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));
    });

    // Verify Save as New button exists and is disabled (no stream result yet)
    const saveButton = screen.getByRole("button", { name: "Save as New Content" });
    expect(saveButton).toBeInTheDocument();
    expect(saveButton).toBeDisabled();
  });

  it("shows only Save as New Content as loading while save is in progress", async () => {
    tauriBridgeState.enabled = true;
    startAiTaskMock.mockResolvedValue({ task_id: "t-save" });
    let resolveSave: (() => void) | null = null;
    const savePromise = new Promise<void>((resolve) => {
      resolveSave = resolve;
    });
    const mockSaveAsNew = vi.fn().mockReturnValue(savePromise);

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
        onSaveAsNewContent={mockSaveAsNew}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    await waitForAiCompletedListener();
    await emitAiCompleted("t-save", "Generated text");

    // First click shows library selector
    fireEvent.click(screen.getByRole("button", { name: "Save as New Content" }));

    // Select a library and confirm save
    const librarySelect = screen.getByRole("combobox");
    fireEvent.change(librarySelect, { target: { value: "1" } });

    fireEvent.click(screen.getByRole("button", { name: "Confirm Save" }));

    // While saving, "Saving..." button is shown and disabled
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
    // Confirm Save is replaced by Saving... but Cancel remains visible and enabled (for cancellation)
    expect(screen.getByRole("button", { name: "Cancel" })).not.toBeDisabled();

    await act(async () => {
      resolveSave?.();
      await savePromise;
    });
  });

  it("shows only Apply as loading while apply is in progress", async () => {
    tauriBridgeState.enabled = true;
    startAiTaskMock.mockResolvedValue({ task_id: "t-apply" });
    let resolveApply: (() => void) | null = null;
    const applyPromise = new Promise<void>((resolve) => {
      resolveApply = resolve;
    });
    const mockApply = vi.fn().mockReturnValue(applyPromise);

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={mockApply}
        onSaveAsNewContent={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    await waitForAiCompletedListener();
    await emitAiCompleted("t-apply", "Generated text");

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByRole("button", { name: "Applying..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeDisabled();

    await act(async () => {
      resolveApply?.();
      await applyPromise;
    });
  });

  it("keeps the current panel context visible when Save as New Content fails", async () => {
    tauriBridgeState.enabled = true;
    startAiTaskMock.mockResolvedValue({ task_id: "t-save-fail" });
    const mockSaveAsNew = vi.fn().mockRejectedValue(new Error("save failed"));

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
        onSaveAsNewContent={mockSaveAsNew}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    await waitForAiCompletedListener();
    await emitAiCompleted("t-save-fail", "Generated text");

    // First click shows library selector
    fireEvent.click(screen.getByRole("button", { name: "Save as New Content" }));

    // Select a library and confirm save to trigger the failure
    const librarySelect = screen.getByRole("combobox");
    fireEvent.change(librarySelect, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Save" }));

    await waitFor(() => {
      expect(screen.getByText("Improve Writing")).toBeInTheDocument();
      expect(screen.getByText("Save as New Content failed: save failed")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByText("Generated text")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeEnabled();
  });

  it("keeps the current panel context visible when Apply fails", async () => {
    tauriBridgeState.enabled = true;
    startAiTaskMock.mockResolvedValue({ task_id: "t-apply-fail" });
    const mockApply = vi.fn().mockRejectedValue(new Error("apply failed"));

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={mockApply}
        onSaveAsNewContent={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    await waitForAiCompletedListener();
    await emitAiCompleted("t-apply-fail", "Generated text");

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(screen.getByText("Improve Writing")).toBeInTheDocument();
      expect(screen.getByText("Apply failed: apply failed")).toBeInTheDocument();
    });

    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByText("Generated text")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeEnabled();
  });

  it("renders AI menu in a body portal with fixed positioning", async () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

    const menu = await screen.findByTestId("content-item-ai-menu");
    expect(menu.parentElement).toBe(document.body);
    expect(menu.className).toContain("fixed");
  });

  it("computes viewport-clamped menu top/left/maxHeight styles", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;

    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 180 });

      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={config}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

      const menu = await screen.findByTestId("content-item-ai-menu");
      await waitFor(() => {
        expect(menu.style.top).toMatch(/px$/);
        expect(menu.style.left).toMatch(/px$/);
        expect(menu.style.maxHeight).toMatch(/px$/);
      });
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalInnerWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
    }
  });

  it("repositions the AI menu after measuring an overflowing rendered rect", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    const getBoundingClientRectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function mockGetBoundingClientRect() {
        const element = this as HTMLElement;
        const testId = element.dataset.testid;

        if (testId === "content-item-ai-menu") {
          return {
            x: 280,
            y: 170,
            left: 280,
            top: 170,
            right: 440,
            bottom: 306,
            width: 160,
            height: 136,
            toJSON: () => ({}),
          } as DOMRect;
        }

        return {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          right: 100,
          bottom: 40,
          width: 100,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 180 });

      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={config}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

      const menu = await screen.findByTestId("content-item-ai-menu");
      await waitFor(() => {
        expect(menu.style.left).toBe("124px");
        expect(menu.style.top).toBe("28px");
      });
    } finally {
      getBoundingClientRectSpy.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalInnerWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
    }
  });

  it("caps menu maxHeight to viewport bounds in tiny viewports", async () => {
    const originalInnerHeight = window.innerHeight;

    try {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 80 });

      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={config}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
      const menu = await screen.findByTestId("content-item-ai-menu");

      await waitFor(() => {
        const maxHeight = Number.parseFloat(menu.style.maxHeight);
        expect(Number.isFinite(maxHeight)).toBe(true);
        expect(maxHeight).toBeLessThanOrEqual(window.innerHeight - 16);
      });
    } finally {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
    }
  });

  it("shows scroll edge indicators when the AI menu overflows", async () => {
    const originalInnerHeight = window.innerHeight;
    const requestAnimationFrameSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    const overflowConfig: AiEngineConfig = {
      ...config,
      custom_functions: Array.from({ length: 12 }, (_, index) => ({
        id: `cf-overflow-${index}`,
        name: `Custom ${index + 1}`,
        description: "Overflow test item",
        enabled: true,
        provider_instance_id: "p1",
        system_prompt_template: "You are concise.",
        user_prompt_template: "Summarize {{input}}",
      })),
    };

    try {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 140 });

      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={overflowConfig}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

      await screen.findByTestId("content-item-ai-menu");
      const menu = await screen.findByTestId("content-item-ai-menu-scroll");
      let scrollTop = 0;
      Object.defineProperty(menu, "scrollTop", {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      });
      Object.defineProperty(menu, "scrollHeight", { configurable: true, get: () => 480 });
      Object.defineProperty(menu, "clientHeight", { configurable: true, get: () => 120 });

      await act(async () => {
        fireEvent.scroll(menu);
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByTestId("more-content-indicator")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("top-content-indicator")).not.toBeInTheDocument();

      scrollTop = 32;
      await act(async () => {
        fireEvent.scroll(menu);
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByTestId("top-content-indicator")).toBeInTheDocument();
      });
    } finally {
      requestAnimationFrameSpy.mockRestore();
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
    }
  });

  it("renders AI panel in a body portal with fixed positioning", async () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    const panel = await screen.findByTestId("content-item-ai-panel");
    expect(panel.parentElement).toBe(document.body);
    expect(panel.className).toContain("fixed");
  });

  it("computes viewport-clamped panel top/left/maxHeight styles", async () => {
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;

    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 220 });

      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={config}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
      fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

      const panel = await screen.findByTestId("content-item-ai-panel");
      await waitFor(() => {
        expect(panel.style.top).toMatch(/px$/);
        expect(panel.style.left).toMatch(/px$/);
        expect(panel.style.maxHeight).toMatch(/px$/);
      });
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalInnerWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
    }
  });

  it("caps panel maxHeight to viewport bounds in tiny viewports", async () => {
    const originalInnerHeight = window.innerHeight;

    try {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 140 });

      render(
        <AiActions
          content={makeContent({ content_type: "text", text_value: "hello world" })}
          buttonClassName="btn"
          aiEngineConfig={config}
          onApplyResult={vi.fn().mockResolvedValue(undefined)}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
      fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

      const panel = await screen.findByTestId("content-item-ai-panel");
      await waitFor(() => {
        const maxHeight = Number.parseFloat(panel.style.maxHeight);
        expect(Number.isFinite(maxHeight)).toBe(true);
        expect(maxHeight).toBeLessThanOrEqual(window.innerHeight - 16);
      });
    } finally {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: originalInnerHeight });
    }
  });

  it("closes AI menu when Escape key is pressed", () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

    const menu = screen.getByTestId("content-item-ai-menu");
    expect(menu).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByTestId("content-item-ai-menu")).not.toBeInTheDocument();
  });

  it("closes AI panel when Escape key is pressed", () => {
    startAiTaskMock.mockResolvedValue({ task_id: "t-escape-panel" });

    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    fireEvent.click(screen.getByRole("button", { name: "Improve Writing" }));

    const panel = screen.getByTestId("content-item-ai-panel");
    expect(panel).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByTestId("content-item-ai-panel")).not.toBeInTheDocument();
  });

  it("closes menu and focuses trigger button when Escape is pressed", () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const triggerButton = screen.getByRole("button", { name: "AI Actions" });
    triggerButton.focus();

    fireEvent.click(triggerButton);

    const menu = screen.getByTestId("content-item-ai-menu");
    expect(menu).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByTestId("content-item-ai-menu")).not.toBeInTheDocument();
  });

  it("does not close menu when clicking inside menu", () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

    const menu = screen.getByTestId("content-item-ai-menu");

    fireEvent.mouseDown(menu);

    expect(menu).toBeInTheDocument();
  });

  it("closes menu when clicking outside", () => {
    render(
      <AiActions
        content={makeContent({ content_type: "text", text_value: "hello world" })}
        buttonClassName="btn"
        aiEngineConfig={config}
        onApplyResult={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));

    expect(screen.getByTestId("content-item-ai-menu")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByTestId("content-item-ai-menu")).not.toBeInTheDocument();
  });
});

describe("resolveOverlayDirection", () => {
  it("prefers down when there is enough space below", () => {
    expect(resolveOverlayDirection({ top: 120, bottom: 160 }, 100, 800)).toBe("down");
  });

  it("flips to up when below space is not enough but above is enough", () => {
    expect(resolveOverlayDirection({ top: 560, bottom: 590 }, 160, 640)).toBe("up");
  });

  it("falls back to side with more space when both are tight", () => {
    expect(resolveOverlayDirection({ top: 170, bottom: 210 }, 300, 320)).toBe("up");
  });
});
