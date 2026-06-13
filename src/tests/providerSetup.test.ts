import { describe, it, expect } from "vitest";
import { areProvidersConfigured, shouldShowProviderSetupPrompt } from "../lib/providerSetup";

describe("providerSetup", () => {
  it("areProvidersConfigured returns true when ASR and LLM are both ready", () => {
    expect(
      areProvidersConfigured({
        activeAsrProvider: "volcengine",
        activeLlmProvider: "ark",
        asrConfigured: true,
        llmConfigured: true,
        volcengineConfigured: true,
        arkConfigured: true,
      }),
    ).toBe(true);
  });

  it("areProvidersConfigured returns false when ASR provider is missing", () => {
    expect(
      areProvidersConfigured({
        activeAsrProvider: "volcengine",
        activeLlmProvider: "ark",
        asrConfigured: false,
        llmConfigured: true,
        volcengineConfigured: false,
        arkConfigured: true,
      }),
    ).toBe(false);
  });

  it("areProvidersConfigured returns false when LLM provider is missing", () => {
    expect(
      areProvidersConfigured({
        activeAsrProvider: "volcengine",
        activeLlmProvider: "ark",
        asrConfigured: true,
        llmConfigured: false,
        volcengineConfigured: true,
        arkConfigured: false,
      }),
    ).toBe(false);
  });

  it("areProvidersConfigured returns true for non-volcengine ASR when ready", () => {
    expect(
      areProvidersConfigured({
        activeAsrProvider: "whisper",
        activeLlmProvider: "ark",
        asrConfigured: true,
        llmConfigured: true,
        volcengineConfigured: false,
        arkConfigured: true,
      }),
    ).toBe(true);
  });

  it("shouldShowProviderSetupPrompt shows first-run prompt when providers are missing", () => {
    expect(
      shouldShowProviderSetupPrompt(
        {
          activeAsrProvider: "whisper",
          activeLlmProvider: "ark",
          asrConfigured: false,
          llmConfigured: false,
          volcengineConfigured: false,
          arkConfigured: false,
        },
        null,
      ),
    ).toBe(true);
  });

  it("shouldShowProviderSetupPrompt does not repeat after user deferred", () => {
    expect(
      shouldShowProviderSetupPrompt(
        {
          activeAsrProvider: "whisper",
          activeLlmProvider: "ark",
          asrConfigured: false,
          llmConfigured: false,
          volcengineConfigured: false,
          arkConfigured: false,
        },
        "1",
      ),
    ).toBe(false);
  });

  it("shouldShowProviderSetupPrompt hides when providers are already configured", () => {
    expect(
      shouldShowProviderSetupPrompt(
        {
          activeAsrProvider: "whisper",
          activeLlmProvider: "ark",
          asrConfigured: true,
          llmConfigured: true,
          volcengineConfigured: false,
          arkConfigured: true,
        },
        null,
      ),
    ).toBe(false);
  });
});
