import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Content } from "../types";
import {
  resolveTemplateValuesForText,
  resolveTemplateValuesForContent,
  EMPTY_TEMPLATE_VALUES,
  type TemplateValues,
} from "../utils/templateInsert";
import * as tauriApi from "../api/tauri";
import { useTemplateVariablesStore } from "../store";

vi.mock("../api/tauri", () => ({ extractTemplateVariables: vi.fn() }));

vi.mock("../store", () => ({ useTemplateVariablesStore: { getState: vi.fn() } }));

function mockStore(requestVariables: (variables: string[]) => Promise<TemplateValues | null>) {
  vi.mocked(useTemplateVariablesStore.getState).mockReturnValue({
    dialogMode: "inline",
    activeDialogMode: null,
    isOpen: false,
    variables: [],
    values: {},
    recentValues: {},
    error: null,
    resolver: null,
    setDialogMode: vi.fn(),
    requestVariables,
    setVariableValue: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
  });
}

const now = Date.now();

function makeContent(overrides: Partial<Content> = {}): Content {
  return {
    id: 1,
    library_id: 1,
    content_type: "text",
    text_value: null,
    image_path: null,
    is_starred: false,
    position: 0,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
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

  describe("resolveTemplateValuesForContent", () => {
    it("returns empty values when content is null", async () => {
      const result = await resolveTemplateValuesForContent(null);
      expect(result).toEqual(EMPTY_TEMPLATE_VALUES);
    });

    it("returns empty values when content is undefined", async () => {
      const result = await resolveTemplateValuesForContent(undefined);
      expect(result).toEqual(EMPTY_TEMPLATE_VALUES);
    });

    it("returns empty values for non-text content", async () => {
      const result = await resolveTemplateValuesForContent(
        makeContent({ content_type: "image", image_path: "/test/image.png" }),
      );
      expect(result).toEqual(EMPTY_TEMPLATE_VALUES);
    });

    it("returns empty values for text content with no text value", async () => {
      const result = await resolveTemplateValuesForContent(makeContent({ text_value: null }));
      expect(result).toEqual(EMPTY_TEMPLATE_VALUES);
    });

    it("resolves template values for text content with variables", async () => {
      const extractTemplateVariablesSpy = vi.mocked(tauriApi.extractTemplateVariables);
      extractTemplateVariablesSpy.mockResolvedValue(["name"]);
      const mockResult: TemplateValues = { name: "Bob" };
      const mockRequestVariables = vi.fn().mockResolvedValue(mockResult);
      mockStore(mockRequestVariables);

      const result = await resolveTemplateValuesForContent(makeContent({ text_value: "Hello, {{name}}!" }));

      expect(result).toEqual(mockResult);
      expect(extractTemplateVariablesSpy).toHaveBeenCalledWith("Hello, {{name}}!");
    });
  });
});
