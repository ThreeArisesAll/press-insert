import { describe, expect, it } from "vitest";
import {
  buildDefaultXPostSystemPrompt,
  DEFAULT_AI_ENGINE_CONFIG,
  getDefaultAiSystemPrompt,
  getEffectiveAiSystemPrompt,
} from "../types/ai";

describe("AI system prompt helpers", () => {
  it("builds the default X Post prompt with tone and max length", () => {
    const prompt = buildDefaultXPostSystemPrompt({
      tone: "professional",
      max_length: "220",
      system_prompt_override: null,
    });

    expect(prompt).toContain("Tone: professional.");
    expect(prompt).toContain("Maximum length: 220 characters.");
    expect(prompt).toContain("exactly one publish-ready X post");
  });

  it("uses the X Post custom override when present", () => {
    const functionParams = {
      ...DEFAULT_AI_ENGINE_CONFIG.function_params,
      x_post: {
        ...DEFAULT_AI_ENGINE_CONFIG.function_params.x_post,
        system_prompt_override: "Custom X post instructions.",
      },
    };

    expect(getEffectiveAiSystemPrompt("x_post", functionParams)).toBe(
      "Custom X post instructions.",
    );
  });

  it("falls back to the default X Post prompt when override is blank", () => {
    const functionParams = {
      ...DEFAULT_AI_ENGINE_CONFIG.function_params,
      x_post: {
        ...DEFAULT_AI_ENGINE_CONFIG.function_params.x_post,
        system_prompt_override: "   ",
      },
    };

    expect(getEffectiveAiSystemPrompt("x_post", functionParams)).toBe(
      getDefaultAiSystemPrompt("x_post", functionParams),
    );
  });
});
