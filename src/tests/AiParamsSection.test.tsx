import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { AiParamsSection } from "../components/modals/settings/components/AiParamsSection";
import type { AiEngineConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

const mockConfig: AiEngineConfig = { ...DEFAULT_AI_ENGINE_CONFIG };

describe("AiParamsSection", () => {
  it("renders without crashing with default config", () => {
    render(<AiParamsSection config={mockConfig} onConfigChange={vi.fn()} />);
    // I18nProvider translates "settings.parameters" to "AI Action Parameters"
    expect(screen.getByText("AI Action Parameters")).toBeInTheDocument();
  });

  it("shows translation language priority input", () => {
    render(<AiParamsSection config={mockConfig} onConfigChange={vi.fn()} />);
    const input = screen.getByPlaceholderText("en, zh-CN, ja");
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue("en, zh-CN, ja");
  });

  it("calls onConfigChange when translation priority is updated", () => {
    const onConfigChange = vi.fn();
    render(<AiParamsSection config={mockConfig} onConfigChange={onConfigChange} />);

    const input = screen.getByPlaceholderText("en, zh-CN, ja");
    fireEvent.change(input, { target: { value: "fr, de" } });
    fireEvent.blur(input);

    expect(onConfigChange).toHaveBeenCalledTimes(1);
    const newConfig = onConfigChange.mock.calls[0][0] as AiEngineConfig;
    expect(newConfig.function_params.translation.target_languages_priority).toEqual(["fr", "de"]);
  });

  it("renders segmented controls for tone and output format", () => {
    render(<AiParamsSection config={mockConfig} onConfigChange={vi.fn()} />);
    expect(screen.getByText("Translation: Tone")).toBeInTheDocument();
    expect(screen.getByText("Optimize Prompt: Output Format")).toBeInTheDocument();
  });

  it("renders TikTok and X post parameter sections", () => {
    render(<AiParamsSection config={mockConfig} onConfigChange={vi.fn()} />);
    expect(screen.getByText("TikTok Script: Duration (seconds)")).toBeInTheDocument();
    expect(screen.getByText("TikTok Script: Tone")).toBeInTheDocument();
    expect(screen.getByText("X Post: Tone")).toBeInTheDocument();
    expect(screen.getByText("X Post: Max Length")).toBeInTheDocument();
  });
});
