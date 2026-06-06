import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { ProviderConfigSection } from "../components/modals/settings/components/ProviderConfigSection";
import type { AiEngineConfig } from "../types";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

const mockConfig: AiEngineConfig = { ...DEFAULT_AI_ENGINE_CONFIG, providers: [] };

const mockConfigWithProvider: AiEngineConfig = {
  ...DEFAULT_AI_ENGINE_CONFIG,
  providers: [
    {
      id: "prov-1",
      name: "Test Provider",
      provider_type: "openai",
      api_base_url: "https://api.openai.com/v1",
      api_key: "sk-test",
      model: "gpt-4",
      max_tokens: 4096,
      temperature: 0.7,
      timeout_ms: 30000,
    },
  ],
};

const mockValidateProvider = vi.fn(async () => ({ ok: true, latency_ms: 150, error: null }));

const defaultProps = {
  config: mockConfig,
  onConfigChange: vi.fn(),
  onValidateProvider: mockValidateProvider,
  editingProviderId: null as string | null,
  onEditingProviderIdChange: vi.fn(),
  validationLoadingId: null as string | null,
  onValidationLoadingIdChange: vi.fn(),
  validationMessages: {} as Record<string, string>,
  onValidationMessagesChange: vi.fn(),
};

describe("ProviderConfigSection", () => {
  it("renders without crashing with empty providers", () => {
    render(<ProviderConfigSection {...defaultProps} />);
    expect(screen.getByText("AI Engine")).toBeInTheDocument();
  });

  it("shows empty state when no providers configured", () => {
    render(<ProviderConfigSection {...defaultProps} />);
    expect(screen.getByText(/No providers/)).toBeInTheDocument();
  });

  it("shows provider list when providers exist", () => {
    render(<ProviderConfigSection {...defaultProps} config={mockConfigWithProvider} />);
    expect(screen.getByText("Test Provider")).toBeInTheDocument();
  });

  it("renders add provider button", () => {
    render(<ProviderConfigSection {...defaultProps} />);
    expect(screen.getByText("Add Provider")).toBeInTheDocument();
  });

  it("renders provider bindings section", () => {
    render(<ProviderConfigSection {...defaultProps} />);
    expect(screen.getByText("Provider Bindings")).toBeInTheDocument();
  });
});
