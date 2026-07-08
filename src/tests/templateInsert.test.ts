import { describe, expect, it, vi, beforeEach } from "vitest";
import { resolveTemplateValuesForText, EMPTY_TEMPLATE_VALUES, type TemplateValues } from "../utils/templateInsert";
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
    error: null,
    resolver: null,
    inflightDetached: false,
    requestVariables,
    setVariableValue: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
    cancelInflightDetached: vi.fn(),
  });
}

describe("templateInsert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("resolveTemplateValuesForText", () => {
    it("returns empty values when no variables are found", async () => {
      const extractTemplateVariablesSpy = vi.mocked(tauriApi.extractTemplateVariables);
      extractTemplateVariablesSpy.mockResolvedValue([]);

      const result = await resolveTemplateValuesForText("Hello, world!");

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

      const result = await resolveTemplateValuesForText("Hello, {{name}}! Your email is {{email}}");

      expect(result).toEqual(mockResult);
      expect(mockRequestVariables).toHaveBeenCalledWith(mockVariables);
    });
  });
});
