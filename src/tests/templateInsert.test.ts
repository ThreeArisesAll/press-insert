import { describe, expect, it, vi, beforeEach } from "vitest";
import { resolveTemplateValuesForTexts, EMPTY_TEMPLATE_VALUES, type TemplateValues } from "../utils/templateInsert";
import * as tauriApi from "../api";
import { useTemplateVariablesStore } from "../store";

vi.mock("../api", () => ({ extractTemplateVariables: vi.fn() }));

vi.mock("../store", () => ({ useTemplateVariablesStore: { getState: vi.fn() } }));

function mockStore(requestVariables: (variables: string[]) => Promise<TemplateValues | null>) {
  vi.mocked(useTemplateVariablesStore.getState).mockReturnValue({
    isOpen: false,
    variables: [],
    values: {},
    recentValues: {},
    resolver: null,
    requestVariables,
    setVariableValue: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
  });
}

describe("templateInsert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("resolveTemplateValuesForTexts", () => {
    it("returns empty values when no variables are found", async () => {
      const extractTemplateVariablesSpy = vi.mocked(tauriApi.extractTemplateVariables);
      extractTemplateVariablesSpy.mockResolvedValue([]);

      const result = await resolveTemplateValuesForTexts(["Hello, world!"]);

      expect(result).toEqual(EMPTY_TEMPLATE_VALUES);
      expect(extractTemplateVariablesSpy).toHaveBeenCalledWith("Hello, world!");
    });

    it("requests variables when variables are found", async () => {
      const mockVariables = ["name", "email"];
      const mockResult: TemplateValues = { name: "Alice", email: "alice@example.com" };
      const extractTemplateVariablesSpy = vi.mocked(tauriApi.extractTemplateVariables);
      extractTemplateVariablesSpy.mockResolvedValue(mockVariables);
      const mockRequestVariables = vi.fn().mockResolvedValue(mockResult);
      mockStore(mockRequestVariables);

      const result = await resolveTemplateValuesForTexts(["Hello, {{name}}! Your email is {{email}}"]);

      expect(result).toEqual(mockResult);
      expect(mockRequestVariables).toHaveBeenCalledWith(mockVariables);
    });

    it("extracts each text at its own boundary so a bare brace cannot hide a variable", async () => {
      // Regression: joining "Literal {{" and "{{name}}" into one string made the
      // parser consume both as a single invalid token, so `name` was never requested.
      const extractTemplateVariablesSpy = vi.mocked(tauriApi.extractTemplateVariables);
      extractTemplateVariablesSpy.mockImplementation(async (text: string) => {
        if (text === "{{name}}") return ["name"];
        return [];
      });
      const mockResult: TemplateValues = { name: "Ada" };
      const mockRequestVariables = vi.fn().mockResolvedValue(mockResult);
      mockStore(mockRequestVariables);

      const result = await resolveTemplateValuesForTexts(["Literal {{", "{{name}}"]);

      expect(result).toEqual(mockResult);
      expect(extractTemplateVariablesSpy).toHaveBeenCalledWith("Literal {{");
      expect(extractTemplateVariablesSpy).toHaveBeenCalledWith("{{name}}");
      expect(mockRequestVariables).toHaveBeenCalledWith(["name"]);
    });

    it("merges per-text variables in first-seen order without duplicates", async () => {
      const extractTemplateVariablesSpy = vi.mocked(tauriApi.extractTemplateVariables);
      extractTemplateVariablesSpy.mockImplementation(async (text: string) => {
        if (text === "{{name}} {{email}}") return ["name", "email"];
        if (text === "{{email}} {{topic}}") return ["email", "topic"];
        return [];
      });
      const mockRequestVariables = vi.fn().mockResolvedValue({});
      mockStore(mockRequestVariables);

      await resolveTemplateValuesForTexts(["{{name}} {{email}}", "{{email}} {{topic}}"]);

      expect(mockRequestVariables).toHaveBeenCalledWith(["name", "email", "topic"]);
    });
  });
});
