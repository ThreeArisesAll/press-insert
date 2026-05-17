import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  // Clipboard
  getClipboardText,
  setClipboardText,
  getClipboardImage,
  startClipboardMonitoring,
  stopClipboardMonitoring,
  isClipboardMonitoringEnabled,
  getClipboardMaxItems,
  // Shortcut & Insert
  registerGlobalShortcut,
  unregisterGlobalShortcut,
  showInsertWindow,
  hideInsertWindow,
  getForegroundWindowInfo,
  getPreviousFocusAnchorRect,
  getPreviousFocusAnchorContext,
  copyAndPasteContent,
  // Combo Insert
  comboWriteClipboard,
  comboSimulatePaste,
  comboReturnToPreviousWindow,
  comboPerformInsert,
  comboPerformInsertSequence,
  // Template
  extractTemplateVariables,
  renderTemplateText,
  resolveDirectInsertTemplateValues,
  // License
  activateLicense,
  validateLicense,
  getMachineCode,
  checkIsPremium,
  // Settings
  getSetting,
  getAutostartEnabled,
  setAutostartEnabled,
  // AI Engine
  getAiEngineConfig,
  setAiEngineConfig,
  startAiTask,
  cancelAiTask,
  validateAiProvider,
  // Window
  showMainWindow,
  hideMainWindow,
  toggleAlwaysOnTop,
  setWindowBehavior,
  // Data Exchange
  exportCustomLibrariesToFile,
  detectImportJsonFormat,
  importCustomLibrariesJson,
} from "../api/tauri";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";
import type { ActivationResult } from "../types";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

// ---------------------------------------------------------------------------
// Clipboard API
// ---------------------------------------------------------------------------
describe("tauri API clipboard operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getClipboardText returns current clipboard text", async () => {
    mockInvoke.mockResolvedValueOnce("clipboard content");

    const result = await getClipboardText();

    expect(mockInvoke).toHaveBeenCalledWith("get_clipboard_text");
    expect(result).toBe("clipboard content");
  });

  it("getClipboardText throws on failure", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Clipboard access denied"));

    await expect(getClipboardText()).rejects.toThrow("Clipboard access denied");
  });

  it("setClipboardText writes to clipboard", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await setClipboardText("new text");

    expect(mockInvoke).toHaveBeenCalledWith("set_clipboard_text", {
      text: "new text",
    });
  });

  it("getClipboardImage returns image path when available", async () => {
    mockInvoke.mockResolvedValueOnce("/path/to/image.png");

    const result = await getClipboardImage();

    expect(result).toBe("/path/to/image.png");
  });

  it("getClipboardImage returns null when no image on clipboard", async () => {
    mockInvoke.mockResolvedValueOnce(null);

    const result = await getClipboardImage();

    expect(result).toBeNull();
  });

  it("startClipboardMonitoring starts monitoring", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await startClipboardMonitoring();

    expect(mockInvoke).toHaveBeenCalledWith("start_clipboard_monitoring");
  });

  it("stopClipboardMonitoring stops monitoring", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await stopClipboardMonitoring();

    expect(mockInvoke).toHaveBeenCalledWith("stop_clipboard_monitoring");
  });

  it("isClipboardMonitoringEnabled returns monitoring state", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await isClipboardMonitoringEnabled();

    expect(result).toBe(true);
  });

  it("getClipboardMaxItems returns max item limit", async () => {
    mockInvoke.mockResolvedValueOnce(500);

    const result = await getClipboardMaxItems();

    expect(result).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// Shortcut & Insert API
// ---------------------------------------------------------------------------
describe("tauri API shortcut and insert operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registerGlobalShortcut registers the Insert key shortcut", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await registerGlobalShortcut();

    expect(mockInvoke).toHaveBeenCalledWith("register_insert_shortcut");
    expect(result).toBe(true);
  });

  it("unregisterGlobalShortcut unregisters the Insert key shortcut", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await unregisterGlobalShortcut();

    expect(mockInvoke).toHaveBeenCalledWith("unregister_insert_shortcut");
    expect(result).toBe(true);
  });

  it("showInsertWindow returns foreground window info", async () => {
    const info = {
      window_title: "Notepad",
      process_name: "notepad.exe",
      window_handle: "0xABC",
      focus_handle: "0xDEF",
    };
    mockInvoke.mockResolvedValueOnce(info);

    const result = await showInsertWindow();

    expect(mockInvoke).toHaveBeenCalledWith("show_insert_window");
    expect(result.process_name).toBe("notepad.exe");
  });

  it("hideInsertWindow hides the window", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await hideInsertWindow();

    expect(mockInvoke).toHaveBeenCalledWith("hide_insert_window");
    expect(result).toBe(true);
  });

  it("getForegroundWindowInfo returns current foreground info", async () => {
    mockInvoke.mockResolvedValueOnce({
      window_title: "Code",
      process_name: "code.exe",
      window_handle: null,
      focus_handle: null,
    });

    const result = await getForegroundWindowInfo();

    expect(mockInvoke).toHaveBeenCalledWith("get_foreground_window_info_cmd");
    expect(result.window_title).toBe("Code");
  });

  it("getPreviousFocusAnchorRect returns null when no previous anchor", async () => {
    mockInvoke.mockResolvedValueOnce(null);

    const result = await getPreviousFocusAnchorRect();

    expect(result).toBeNull();
  });

  it("getPreviousFocusAnchorContext returns null when no context", async () => {
    mockInvoke.mockResolvedValueOnce(null);

    const result = await getPreviousFocusAnchorContext();

    expect(result).toBeNull();
  });

  describe("copyAndPasteContent", () => {
    it("calls without templateValues when none provided", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Pasted",
        needs_manual_paste: false,
      });

      const result = await copyAndPasteContent(42);

      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", {
        contentId: 42,
      });
      expect(result.success).toBe(true);
    });

    it("passes templateValues when provided", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Pasted with values",
        needs_manual_paste: false,
      });

      await copyAndPasteContent(42, { name: "Alice", date: "2024-01-01" });

      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", {
        contentId: 42,
        templateValues: { name: "Alice", date: "2024-01-01" },
      });
    });

    it("passes templateValues when empty object (non-empty keys check)", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Pasted",
        needs_manual_paste: false,
      });

      await copyAndPasteContent(42, {});

      // Empty object — no keys, so should call without templateValues
      expect(mockInvoke).toHaveBeenCalledWith("copy_and_paste_content", {
        contentId: 42,
      });
    });

    it("throws on failure", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Paste failed"));

      await expect(copyAndPasteContent(1)).rejects.toThrow("Paste failed");
    });
  });
});

// ---------------------------------------------------------------------------
// Combo Insert API
// ---------------------------------------------------------------------------
describe("tauri API combo insert operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("comboWriteClipboard writes text to clipboard", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await comboWriteClipboard("combo text");

    expect(mockInvoke).toHaveBeenCalledWith("combo_write_clipboard", {
      text: "combo text",
    });
  });

  it("comboSimulatePaste triggers paste simulation", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await comboSimulatePaste();

    expect(mockInvoke).toHaveBeenCalledWith("combo_simulate_paste");
  });

  describe("comboReturnToPreviousWindow", () => {
    it("returns window info on success", async () => {
      const info = {
        window_title: "Terminal",
        process_name: "cmd.exe",
        window_handle: "0x123",
        focus_handle: "0x456",
      };
      mockInvoke.mockResolvedValueOnce(info);

      const result = await comboReturnToPreviousWindow();

      expect(mockInvoke).toHaveBeenCalledWith("combo_return_to_previous_window");
      expect(result?.window_title).toBe("Terminal");
    });

    it("propagates error when backend throws (catch is dead code without await)", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("No previous window"));

      await expect(comboReturnToPreviousWindow()).rejects.toThrow("No previous window");
    });

    it("propagates non-Error rejections unchanged", async () => {
      mockInvoke.mockRejectedValueOnce("just a string");

      await expect(comboReturnToPreviousWindow()).rejects.toBe("just a string");
    });
  });

  describe("comboPerformInsert", () => {
    it("performs insert without template values", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Inserted",
        needs_manual_paste: false,
      });

      const result = await comboPerformInsert("hello");

      expect(mockInvoke).toHaveBeenCalledWith("combo_perform_insert", {
        text: "hello",
      });
      expect(result.success).toBe(true);
    });

    it("passes templateValues when provided", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Inserted",
        needs_manual_paste: false,
      });

      await comboPerformInsert("hello {{name}}", { name: "World" });

      expect(mockInvoke).toHaveBeenCalledWith("combo_perform_insert", {
        text: "hello {{name}}",
        templateValues: { name: "World" },
      });
    });
  });

  describe("comboPerformInsertSequence", () => {
    it("passes text parts without templateValues", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Sequence done",
        needs_manual_paste: false,
      });

      await comboPerformInsertSequence([{ kind: "text", text: "Hello" }]);

      expect(mockInvoke).toHaveBeenCalledWith("combo_perform_insert", {
        parts: [{ kind: "text", text: "Hello" }],
      });
    });

    it("passes mixed parts with templateValues", async () => {
      mockInvoke.mockResolvedValueOnce({
        success: true,
        message: "Sequence done",
        needs_manual_paste: false,
      });

      await comboPerformInsertSequence(
        [
          { kind: "text", text: "Hello {{name}}" },
          { kind: "image", imagePath: "/img.png" },
        ],
        { name: "World" },
      );

      expect(mockInvoke).toHaveBeenCalledWith("combo_perform_insert", {
        parts: [
          { kind: "text", text: "Hello {{name}}" },
          { kind: "image", imagePath: "/img.png" },
        ],
        templateValues: { name: "World" },
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Template API
// ---------------------------------------------------------------------------
describe("tauri API template operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("extractTemplateVariables parses variables from text", async () => {
    mockInvoke.mockResolvedValueOnce(["name", "date"]);

    const result = await extractTemplateVariables("Hello {{name}}, today is {{date}}");

    expect(mockInvoke).toHaveBeenCalledWith("extract_template_variables", {
      text: "Hello {{name}}, today is {{date}}",
    });
    expect(result).toEqual(["name", "date"]);
  });

  it("extractTemplateVariables returns empty array for text without templates", async () => {
    mockInvoke.mockResolvedValueOnce([]);

    const result = await extractTemplateVariables("Plain text");

    expect(result).toEqual([]);
  });

  it("extractTemplateVariables throws on failure", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Parse error"));

    await expect(extractTemplateVariables("{{bad")).rejects.toThrow("Parse error");
  });

  it("renderTemplateText renders with provided values", async () => {
    mockInvoke.mockResolvedValueOnce("Hello World");

    const result = await renderTemplateText("Hello {{name}}", {
      name: "World",
    });

    expect(mockInvoke).toHaveBeenCalledWith("render_template_text", {
      input: {
        text: "Hello {{name}}",
        values: { name: "World" },
      },
    });
    expect(result).toBe("Hello World");
  });

  it("renderTemplateText throws on failure", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Render error"));

    await expect(renderTemplateText("{{x}}", { x: "1" })).rejects.toThrow("Render error");
  });

  it("resolveDirectInsertTemplateValues resolves with values", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await resolveDirectInsertTemplateValues("req-1", { key: "value" });

    expect(mockInvoke).toHaveBeenCalledWith("resolve_pi_direct_insert_template_values", {
      input: { requestId: "req-1", values: { key: "value" }, error: undefined },
    });
  });

  it("resolveDirectInsertTemplateValues resolves with null values (user cancelled)", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await resolveDirectInsertTemplateValues("req-1", null);

    expect(mockInvoke).toHaveBeenCalledWith("resolve_pi_direct_insert_template_values", {
      input: { requestId: "req-1", values: null, error: undefined },
    });
  });

  it("resolveDirectInsertTemplateValues resolves with error", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await resolveDirectInsertTemplateValues("req-1", null, "User cancelled");

    expect(mockInvoke).toHaveBeenCalledWith("resolve_pi_direct_insert_template_values", {
      input: {
        requestId: "req-1",
        values: null,
        error: "User cancelled",
      },
    });
  });
});

// ---------------------------------------------------------------------------
// License API
// ---------------------------------------------------------------------------
describe("tauri API license operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("activateLicense activates with a license key", async () => {
    const result: ActivationResult = {
      success: true,
      message: "License activated",
      license_info: null,
      requires_migration: false,
    };
    mockInvoke.mockResolvedValueOnce(result);

    const response = await activateLicense("XXXX-XXXX-XXXX");

    expect(mockInvoke).toHaveBeenCalledWith("activate_license_command", {
      licenseKey: "XXXX-XXXX-XXXX",
    });
    expect(response.success).toBe(true);
  });

  it("activateLicense returns failure for invalid key", async () => {
    const result: ActivationResult = {
      success: false,
      message: "Invalid license key",
      license_info: null,
      requires_migration: false,
    };
    mockInvoke.mockResolvedValueOnce(result);

    const response = await activateLicense("BAD-KEY");

    expect(response.success).toBe(false);
    expect(response.message).toContain("Invalid");
  });

  it("activateLicense throws on network error", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Network error"));

    await expect(activateLicense("KEY")).rejects.toThrow("Network error");
  });

  it("validateLicense returns validation result", async () => {
    mockInvoke.mockResolvedValueOnce({
      valid: true,
      error: null,
      license_key: "XXXX-XXXX",
      activation_limit: 5,
      usage_count: 1,
      instance_count: 1,
      instance_id: "inst-1",
    });

    const result = await validateLicense();

    expect(mockInvoke).toHaveBeenCalledWith("validate_license_command");
    expect(result.valid).toBe(true);
    expect(result.license_key).toBe("XXXX-XXXX");
  });

  it("getMachineCode returns machine code", async () => {
    mockInvoke.mockResolvedValueOnce("MACHINE-123");

    const result = await getMachineCode();

    expect(result).toBe("MACHINE-123");
  });

  it("checkIsPremium returns premium status", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await checkIsPremium();

    expect(result).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Settings API gaps
// ---------------------------------------------------------------------------
describe("tauri API settings gaps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getSetting returns a value for an existing key", async () => {
    mockInvoke.mockResolvedValueOnce("dark");

    const result = await getSetting("theme");

    expect(mockInvoke).toHaveBeenCalledWith("get_setting", { key: "theme" });
    expect(result).toBe("dark");
  });

  it("getSetting returns null for unset key", async () => {
    mockInvoke.mockResolvedValueOnce(null);

    const result = await getSetting("nonexistent");

    expect(result).toBeNull();
  });

  it("getSetting throws on failure", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("Setting error"));

    await expect(getSetting("key")).rejects.toThrow("Setting error");
  });

  it("getAutostartEnabled returns autostart state", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await getAutostartEnabled();

    expect(mockInvoke).toHaveBeenCalledWith("is_autostart_enabled");
    expect(result).toBe(true);
  });

  it("setAutostartEnabled enables autostart and returns effective status", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await setAutostartEnabled(true);

    expect(mockInvoke).toHaveBeenCalledWith("set_autostart_enabled", {
      enabled: true,
    });
    expect(result).toBe(true);
  });

  it("setAutostartEnabled disables autostart and returns effective status", async () => {
    mockInvoke.mockResolvedValueOnce(false);

    const result = await setAutostartEnabled(false);

    expect(mockInvoke).toHaveBeenCalledWith("set_autostart_enabled", {
      enabled: false,
    });
    expect(result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// AI Engine API gaps
// ---------------------------------------------------------------------------
describe("tauri API AI engine operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getAiEngineConfig - edge cases", () => {
    it("returns default config when backend returns null", async () => {
      mockInvoke.mockResolvedValueOnce(null);

      const result = await getAiEngineConfig();

      expect(result).toEqual(DEFAULT_AI_ENGINE_CONFIG);
    });

    it("returns default config when backend returns empty string", async () => {
      mockInvoke.mockResolvedValueOnce("");

      const result = await getAiEngineConfig();

      expect(result).toEqual(DEFAULT_AI_ENGINE_CONFIG);
    });

    it("returns default config when backend returns whitespace", async () => {
      mockInvoke.mockResolvedValueOnce("   ");

      const result = await getAiEngineConfig();

      expect(result).toEqual(DEFAULT_AI_ENGINE_CONFIG);
    });

    it("returns default config when JSON parsing fails", async () => {
      mockInvoke.mockResolvedValueOnce("{invalid json}");

      const result = await getAiEngineConfig();

      expect(result).toEqual(DEFAULT_AI_ENGINE_CONFIG);
    });

    it("preserves providers array from serialized config", async () => {
      const serialized = JSON.stringify({
        version: 1,
        providers: [
          {
            id: "prov-1",
            name: "My OpenAI",
            provider_type: "openai",
            api_base_url: "https://api.openai.com",
            api_key: "sk-xxx",
            model: "gpt-4",
            max_tokens: 2048,
            temperature: 0.7,
            timeout_ms: 30000,
          },
        ],
        bindings: {},
        function_params: {},
        custom_functions: [],
      });
      mockInvoke.mockResolvedValueOnce(serialized);

      const result = await getAiEngineConfig();

      expect(result.providers).toHaveLength(1);
      expect(result.providers[0].id).toBe("prov-1");
    });

    it("preserves custom_functions with variable_defaults", async () => {
      const serialized = JSON.stringify({
        version: 1,
        providers: [],
        bindings: {},
        function_params: {},
        custom_functions: [
          {
            id: "cf-1",
            name: "Summarize",
            description: "Summarizes text",
            enabled: true,
            provider_instance_id: null,
            system_prompt_template: "Summarize: {{text}}",
            user_prompt_template: "Do it",
            variable_defaults: { text: "default text" },
          },
        ],
      });
      mockInvoke.mockResolvedValueOnce(serialized);

      const result = await getAiEngineConfig();

      expect(result.custom_functions).toHaveLength(1);
      expect(result.custom_functions[0].variable_defaults).toEqual({
        text: "default text",
      });
    });

    it("coerces non-object variable_defaults to empty object", async () => {
      const serialized = JSON.stringify({
        version: 1,
        providers: [],
        bindings: {},
        function_params: {},
        custom_functions: [
          {
            id: "cf-1",
            name: "Bad defaults",
            description: "",
            enabled: true,
            provider_instance_id: null,
            system_prompt_template: "",
            user_prompt_template: "",
            variable_defaults: "not-an-object",
          },
        ],
      });
      mockInvoke.mockResolvedValueOnce(serialized);

      const result = await getAiEngineConfig();

      expect(result.custom_functions[0].variable_defaults).toEqual({});
    });

    it("provides empty array when providers field is non-array", async () => {
      const serialized = JSON.stringify({
        version: 1,
        providers: "not-an-array",
        bindings: {},
        function_params: {},
        custom_functions: null, // non-array custom_functions
      });
      mockInvoke.mockResolvedValueOnce(serialized);

      const result = await getAiEngineConfig();

      expect(result.providers).toEqual([]);
      expect(result.custom_functions).toEqual([]);
    });

    it("does not mutate DEFAULT_AI_ENGINE_CONFIG across calls", async () => {
      mockInvoke.mockResolvedValueOnce(
        JSON.stringify({
          version: 1,
          providers: [],
          bindings: { translation: { instance_id: "prov-1" } },
          function_params: {},
          custom_functions: [],
        }),
      );

      const result = await getAiEngineConfig();

      expect(result.bindings.translation.instance_id).toBe("prov-1");
      // DEFAULT should still have null
      expect(DEFAULT_AI_ENGINE_CONFIG.bindings.translation.instance_id).toBeNull();
    });
  });

  describe("setAiEngineConfig", () => {
    it("serializes and sends config", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      await setAiEngineConfig(DEFAULT_AI_ENGINE_CONFIG);

      expect(mockInvoke).toHaveBeenCalledWith("set_ai_engine_config", {
        input: {
          raw_json: JSON.stringify(DEFAULT_AI_ENGINE_CONFIG),
        },
      });
    });
  });

  describe("AI task operations", () => {
    const sampleInput = {
      function_type: "translation" as const,
      input_text: "Hello",
      provider: {
        provider_type: "openai" as const,
        api_base_url: "https://api.openai.com",
        api_key: "sk-xxx",
        model: "gpt-4",
        max_tokens: 1024,
        temperature: 0.3,
        timeout_ms: 30000,
      },
      function_params: DEFAULT_AI_ENGINE_CONFIG.function_params,
    };

    it("startAiTask starts an AI task", async () => {
      mockInvoke.mockResolvedValueOnce({ task_id: "task-123" });

      const result = await startAiTask(sampleInput);

      expect(mockInvoke).toHaveBeenCalledWith("ai_start_task", {
        input: sampleInput,
      });
      expect(result.task_id).toBe("task-123");
    });

    it("cancelAiTask cancels a running task", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      await cancelAiTask("task-123");

      expect(mockInvoke).toHaveBeenCalledWith("ai_cancel_task", {
        taskId: "task-123",
      });
    });

    it("validateAiProvider validates a provider config", async () => {
      mockInvoke.mockResolvedValueOnce({
        ok: true,
        latency_ms: 250,
        error: null,
      });

      const result = await validateAiProvider(sampleInput.provider);

      expect(mockInvoke).toHaveBeenCalledWith("ai_validate_provider", {
        input: sampleInput.provider,
      });
      expect(result.ok).toBe(true);
    });

    it("startAiTask throws on failure", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("AI service unavailable"));

      await expect(startAiTask(sampleInput)).rejects.toThrow("AI service unavailable");
    });
  });
});

// ---------------------------------------------------------------------------
// Window API
// ---------------------------------------------------------------------------
describe("tauri API window operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("showMainWindow shows the main window", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await showMainWindow();

    expect(mockInvoke).toHaveBeenCalledWith("show_main_window");
  });

  it("hideMainWindow hides the main window", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await hideMainWindow();

    expect(mockInvoke).toHaveBeenCalledWith("hide_main_window");
  });

  it("toggleAlwaysOnTop toggles and returns new state", async () => {
    mockInvoke.mockResolvedValueOnce(true);

    const result = await toggleAlwaysOnTop();

    expect(mockInvoke).toHaveBeenCalledWith("toggle_always_on_top");
    expect(result).toBe(true);
  });

  it("setWindowBehavior sets normal mode", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await setWindowBehavior("normal");

    expect(mockInvoke).toHaveBeenCalledWith("set_window_behavior", {
      input: { mode: "normal" },
    });
  });

  it("setWindowBehavior sets minimize mode", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await setWindowBehavior("minimize");

    expect(mockInvoke).toHaveBeenCalledWith("set_window_behavior", {
      input: { mode: "minimize" },
    });
  });

  it("setWindowBehavior sets always-on-top mode", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await setWindowBehavior("always-on-top");

    expect(mockInvoke).toHaveBeenCalledWith("set_window_behavior", {
      input: { mode: "always-on-top" },
    });
  });
});

// ---------------------------------------------------------------------------
// Data Exchange API
// ---------------------------------------------------------------------------
describe("tauri API data exchange operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("exportCustomLibrariesToFile", () => {
    it("exports with strict missing image policy", async () => {
      mockInvoke.mockResolvedValueOnce({
        file_path: "/tmp/export.zip",
        file_name: "export.zip",
        used_fallback: false,
        library_count: 2,
        content_count: 10,
        image_count: 5,
        video_count: 3,
        audio_count: 2,
        skipped_image_count: 0,
        skipped_video_count: 0,
        skipped_audio_count: 0,
        warnings: [],
      });

      const result = await exportCustomLibrariesToFile("/tmp/export.zip");

      expect(mockInvoke).toHaveBeenCalledWith("export_custom_libraries_to_file", {
        input: {
          file_path: "/tmp/export.zip",
          missing_image_policy: "strict",
        },
      });
      expect(result.library_count).toBe(2);
      expect(result.warnings).toEqual([]);
    });

    it("exports with best-effort missing image policy", async () => {
      mockInvoke.mockResolvedValueOnce({
        file_path: "/tmp/export.zip",
        file_name: "export.zip",
        used_fallback: false,
        library_count: 1,
        content_count: 5,
        image_count: 3,
        video_count: 0,
        audio_count: 0,
        skipped_image_count: 1,
        skipped_video_count: 0,
        skipped_audio_count: 0,
        warnings: ["Missing image: foo.png"],
      });

      const result = await exportCustomLibrariesToFile("/tmp/export.zip", "best-effort");

      expect(mockInvoke).toHaveBeenCalledWith("export_custom_libraries_to_file", {
        input: {
          file_path: "/tmp/export.zip",
          missing_image_policy: "best-effort",
        },
      });
      expect(result.skipped_image_count).toBe(1);
    });

    it("throws on export failure", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Disk full"));

      await expect(exportCustomLibrariesToFile("/tmp/export.zip")).rejects.toThrow("Disk full");
    });
  });

  describe("detectImportJsonFormat", () => {
    it("detects format from file name", async () => {
      mockInvoke.mockResolvedValueOnce({
        is_supported: true,
        detected_format: "press-insert-json",
        version: 1,
        library_count: 3,
        content_count: 15,
        video_count: 0,
        audio_count: 0,
        image_count: 5,
        message: "Valid format",
      });

      const result = await detectImportJsonFormat({
        fileName: "backup.json",
      });

      expect(mockInvoke).toHaveBeenCalledWith("detect_import_json_format", {
        input: {
          file_name: "backup.json",
          file_data_base64: null,
        },
      });
      expect(result.is_supported).toBe(true);
    });

    it("detects format from base64 data", async () => {
      mockInvoke.mockResolvedValueOnce({
        is_supported: true,
        detected_format: "press-insert-json",
        version: 1,
        library_count: 1,
        content_count: 3,
        video_count: 0,
        audio_count: 0,
        image_count: 1,
        message: "Valid",
      });

      const result = await detectImportJsonFormat({
        fileDataBase64: "eyJmb28iOiAiYmFyIn0=",
      });

      expect(mockInvoke).toHaveBeenCalledWith("detect_import_json_format", {
        input: {
          file_name: null,
          file_data_base64: "eyJmb28iOiAiYmFyIn0=",
        },
      });
      expect(result.is_supported).toBe(true);
    });

    it("detects unsupported format", async () => {
      mockInvoke.mockResolvedValueOnce({
        is_supported: false,
        detected_format: "unknown",
        version: null,
        library_count: 0,
        content_count: 0,
        video_count: 0,
        audio_count: 0,
        image_count: 0,
        message: "Unrecognized format",
      });

      const result = await detectImportJsonFormat({ fileName: "data.txt" });

      expect(result.is_supported).toBe(false);
    });
  });

  describe("importCustomLibrariesJson", () => {
    it("imports in incremental mode", async () => {
      mockInvoke.mockResolvedValueOnce({
        detected_format: "press-insert-json",
        version: 1,
        mode: "incremental",
        libraries_processed: 2,
        contents_added: 10,
        contents_updated: 0,
        contents_skipped: 0,
      });

      const result = await importCustomLibrariesJson({ fileName: "import.json" }, "incremental");

      expect(mockInvoke).toHaveBeenCalledWith("import_custom_libraries_json", {
        input: {
          file_name: "import.json",
          file_data_base64: null,
          mode: "incremental",
        },
      });
      expect(result.mode).toBe("incremental");
    });

    it("imports in overwrite mode", async () => {
      mockInvoke.mockResolvedValueOnce({
        detected_format: "press-insert-json",
        version: 1,
        mode: "overwrite",
        libraries_processed: 1,
        contents_added: 5,
        contents_updated: 3,
        contents_skipped: 0,
      });

      const result = await importCustomLibrariesJson(
        { fileName: "import.json", fileDataBase64: "base64data" },
        "overwrite",
      );

      expect(mockInvoke).toHaveBeenCalledWith("import_custom_libraries_json", {
        input: {
          file_name: "import.json",
          file_data_base64: "base64data",
          mode: "overwrite",
        },
      });
      expect(result.mode).toBe("overwrite");
    });

    it("throws on import failure", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Invalid file"));

      await expect(
        importCustomLibrariesJson({ fileName: "bad.json" }, "incremental"),
      ).rejects.toThrow("Invalid file");
    });
  });
});
