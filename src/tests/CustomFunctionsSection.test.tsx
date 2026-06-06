import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { CustomFunctionsSection } from "../components/modals/settings/components/CustomFunctionsSection";
import type { AiEngineConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

const mockConfig: AiEngineConfig = { ...DEFAULT_AI_ENGINE_CONFIG, custom_functions: [] };

const mockConfigWithFunction: AiEngineConfig = {
  ...DEFAULT_AI_ENGINE_CONFIG,
  custom_functions: [
    {
      id: "fn-1",
      name: "Summarize",
      description: "Summarize text",
      enabled: true,
      provider_instance_id: null,
      system_prompt_template: "You are a summarizer.",
      user_prompt_template: "{{input}}",
      variable_defaults: {},
    },
  ],
};

describe("CustomFunctionsSection", () => {
  it("renders without crashing with empty custom functions", () => {
    render(<CustomFunctionsSection config={mockConfig} onConfigChange={vi.fn()} />);
    expect(screen.getByText("Custom Functions")).toBeInTheDocument();
  });

  it("shows empty state message when no custom functions", () => {
    render(<CustomFunctionsSection config={mockConfig} onConfigChange={vi.fn()} />);
    expect(screen.getByText(/No custom functions/)).toBeInTheDocument();
  });

  it("shows custom function list when functions exist", () => {
    render(<CustomFunctionsSection config={mockConfigWithFunction} onConfigChange={vi.fn()} />);
    expect(screen.getByText("Summarize")).toBeInTheDocument();
  });

  it("calls onConfigChange when add button is clicked", () => {
    const onConfigChange = vi.fn();
    render(<CustomFunctionsSection config={mockConfig} onConfigChange={onConfigChange} />);
    const addButton = screen.getByText("Add Custom Function");
    fireEvent.click(addButton);
    expect(onConfigChange).toHaveBeenCalledTimes(1);
  });

  it("renders delete button for existing custom functions", () => {
    render(<CustomFunctionsSection config={mockConfigWithFunction} onConfigChange={vi.fn()} />);
    expect(screen.getByText("DELETE")).toBeInTheDocument();
  });
});
