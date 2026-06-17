import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { AiActionSystemPrompts } from "../components/modals/settings/components/AiActionSystemPrompts";
import type { AiEngineConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

const mockConfig: AiEngineConfig = { ...DEFAULT_AI_ENGINE_CONFIG };

describe("AiActionSystemPrompts", () => {
  it("renders without crashing with default config", () => {
    render(<AiActionSystemPrompts config={mockConfig} onConfigChange={vi.fn()} />);
    expect(screen.getByText("System Prompts")).toBeInTheDocument();
  });

  it("renders all five function prompt sections", () => {
    render(<AiActionSystemPrompts config={mockConfig} onConfigChange={vi.fn()} />);
    expect(screen.getByText("Translation")).toBeInTheDocument();
    expect(screen.getByText("Improve Writing")).toBeInTheDocument();
    expect(screen.getByText("Optimize Prompt")).toBeInTheDocument();
    expect(screen.getByText("TikTok Script")).toBeInTheDocument();
    expect(screen.getByText("X Post")).toBeInTheDocument();
  });

  it("renders textarea for each prompt section", () => {
    render(<AiActionSystemPrompts config={mockConfig} onConfigChange={vi.fn()} />);
    const textareas = screen.getAllByRole("textbox");
    expect(textareas).toHaveLength(5);
  });

  it("calls onConfigChange when prompt text is changed", () => {
    const onConfigChange = vi.fn();
    render(<AiActionSystemPrompts config={mockConfig} onConfigChange={onConfigChange} />);

    const textareas = screen.getAllByRole("textbox");
    fireEvent.change(textareas[0], { target: { value: "Custom translation prompt" } });

    expect(onConfigChange).toHaveBeenCalledTimes(1);
    const newConfig = onConfigChange.mock.calls[0][0] as AiEngineConfig;
    expect(newConfig.function_params.translation.system_prompt_override).toBe("Custom translation prompt");
  });

  it("renders restore default buttons", () => {
    render(<AiActionSystemPrompts config={mockConfig} onConfigChange={vi.fn()} />);
    const restoreButtons = screen.getAllByText("Restore Default");
    expect(restoreButtons).toHaveLength(5);
  });
});
