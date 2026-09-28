import { describe, expect, it, vi, beforeEach } from "vitest";

const mockListen = vi.fn();
const mockGetByLabel = vi.fn();
const mockGetInsertTargetFocusAnchorContext = vi.fn();

const eventListeners: Record<string, Function[]> = {};

function registerEventListener(event: string, handler: Function): void {
  eventListeners[event] = eventListeners[event] || [];
  eventListeners[event].push(handler);
}

function fireEvent(event: string, payload?: unknown): void {
  const handlers = eventListeners[event] || [];
  handlers.forEach((h) => h({ payload }));
}

let mockWindowInstance: {
  once: ReturnType<typeof vi.fn>;
  setPosition: ReturnType<typeof vi.fn>;
  show: ReturnType<typeof vi.fn>;
  setFocus: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  outerSize: ReturnType<typeof vi.fn>;
  _fire: (event: string, payload?: unknown) => void;
};

function createMockWebviewWindow() {
  const listeners: Record<string, Function[]> = {};
  const instance = {
    once: vi.fn((event: string, handler: Function) => {
      listeners[event] = listeners[event] || [];
      listeners[event].push(handler);
    }),
    setPosition: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
    setFocus: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    outerSize: vi.fn().mockResolvedValue({ width: 400, height: 288 }),
    _fire: (event: string, payload?: unknown) => {
      const handlers = listeners[event] || [];
      handlers.forEach((h) => h({ payload }));
    },
  };
  mockWindowInstance = instance;
  return instance;
}

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
  TauriEvent: { WINDOW_CREATED: "tauri://created", WINDOW_DESTROYED: "tauri://destroyed" },
}));

vi.mock("@tauri-apps/api/webviewWindow", () => {
  const WebviewWindow = vi.fn(function (this: any) {
    return Object.assign(this, createMockWebviewWindow());
  }) as unknown as typeof import("@tauri-apps/api/webviewWindow").WebviewWindow & {
    getByLabel: ReturnType<typeof vi.fn>;
  };
  (WebviewWindow as any).getByLabel = (...args: unknown[]) => mockGetByLabel(...args);
  return { WebviewWindow };
});

vi.mock("@tauri-apps/api/dpi", () => ({
  PhysicalPosition: class {
    x: number;
    y: number;
    constructor(x: number, y: number) {
      this.x = x;
      this.y = y;
    }
  },
}));

vi.mock("../api", () => ({
  getInsertTargetFocusAnchorContext: (...args: unknown[]) => mockGetInsertTargetFocusAnchorContext(...args),
}));

import {
  requestTemplateVariablesDetached as requestDetached,
  TEMPLATE_VARIABLES_CANCELLED_EVENT,
  TEMPLATE_VARIABLES_RESOLVED_EVENT,
} from "../utils/templateVariablesDetachedDialog";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

function requestTemplateVariablesDetached(
  variables: string[],
  initialValues: Record<string, string> = {},
  signal?: AbortSignal,
) {
  return requestDetached({
    requestId: "backend-request-1",
    variables,
    initialValues,
    signal: signal ?? new AbortController().signal,
  });
}

async function cancelAndDestroy() {
  await vi.waitFor(() => {
    expect(mockListen).toHaveBeenCalledWith("tauri://destroyed", expect.any(Function), {
      target: { kind: "WebviewWindow", label: "template-variables-dialog" },
    });
  });
  fireEvent(TEMPLATE_VARIABLES_CANCELLED_EVENT, { requestId: getCurrentRequestId() });
  fireEvent("tauri://destroyed");
}

function getCurrentRequestId(): string {
  const options = (WebviewWindow as any).mock.calls[0][1];
  const url = new URL(`http://localhost${options.url}`);
  return url.searchParams.get("requestId") || "any";
}

describe("templateVariablesDetachedDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(eventListeners).forEach((key) => delete eventListeners[key]);
    mockGetInsertTargetFocusAnchorContext.mockResolvedValue(null);
    mockGetByLabel.mockResolvedValue(null);
    mockListen.mockImplementation((event: string, handler: Function) => {
      registerEventListener(event, handler);
      return Promise.resolve(vi.fn());
    });
  });

  describe("requestTemplateVariablesDetached", () => {
    it("returns empty object when variables array is empty", async () => {
      const result = await requestTemplateVariablesDetached([]);
      expect(result).toEqual({});
    });

    it("closes existing dialog window before opening a new one", async () => {
      const existingWindow = createMockWebviewWindow();
      mockGetByLabel.mockResolvedValueOnce(existingWindow).mockResolvedValue(null);

      const promise = requestTemplateVariablesDetached(["name"]);
      await cancelAndDestroy();

      expect(existingWindow.close).toHaveBeenCalled();
      await promise;
    });

    it("does not attempt to close when no existing window", async () => {
      mockGetByLabel.mockResolvedValue(null);

      const promise = requestTemplateVariablesDetached(["name"]);
      await cancelAndDestroy();

      expect(mockGetByLabel).toHaveBeenCalledWith("template-variables-dialog");
      await promise;
    });

    it("creates WebviewWindow with correct options", async () => {
      const promise = requestTemplateVariablesDetached(["name", "email"], { name: "Alice" });

      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      expect(WebviewWindow).toHaveBeenCalledWith(
        "template-variables-dialog",
        expect.objectContaining({
          title: "Fill Template Variables",
          width: 400,
          resizable: false,
          decorations: false,
          transparent: true,
          alwaysOnTop: true,
          skipTaskbar: true,
          focus: true,
        }),
      );

      const options = (WebviewWindow as any).mock.calls[0][1];
      expect(options.url).toContain("view=template-variables");
      expect(options.url).toContain("requestId=");
      expect(options.url).toContain("variables=");
      expect(options.url).toContain("initialValues=");

      await cancelAndDestroy();
      await promise;
    });

    it("centers window when no anchor context is available", async () => {
      mockGetInsertTargetFocusAnchorContext.mockResolvedValue(null);

      const promise = requestTemplateVariablesDetached(["name"]);

      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const options = (WebviewWindow as any).mock.calls[0][1];
      expect(options.center).toBe(true);
      expect(options.visible).toBe(true);

      await cancelAndDestroy();
      await promise;
    });

    it("does not center window when anchor context is available", async () => {
      mockGetInsertTargetFocusAnchorContext.mockResolvedValue({
        anchor: { x: 100, y: 100, width: 200, height: 30 },
        monitor_work_area: { x: 0, y: 0, width: 1920, height: 1080 },
      });

      const promise = requestTemplateVariablesDetached(["name"]);

      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const options = (WebviewWindow as any).mock.calls[0][1];
      expect(options.center).toBe(false);
      expect(options.visible).toBe(false);

      await cancelAndDestroy();
      await promise;
    });

    it("listens for all lifecycle events", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledWith(TEMPLATE_VARIABLES_RESOLVED_EVENT, expect.any(Function));
        expect(mockListen).toHaveBeenCalledWith(TEMPLATE_VARIABLES_CANCELLED_EVENT, expect.any(Function));
      });

      await cancelAndDestroy();
      await promise;
    });

    it("rejects when the window is destroyed without an explicit result", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledWith("tauri://destroyed", expect.any(Function), {
          target: { kind: "WebviewWindow", label: "template-variables-dialog" },
        });
      });
      fireEvent("tauri://destroyed");

      await expect(promise).rejects.toThrow("closed unexpectedly");
    });

    it("rejects with error on tauri error event with string payload", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockWindowInstance.once).toHaveBeenCalledWith("tauri://error", expect.any(Function));
      });

      mockWindowInstance._fire("tauri://error", "Window creation failed");

      await expect(promise).rejects.toThrow("Window creation failed");
    });

    it("rejects with default error on tauri error event with non-string payload", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockWindowInstance.once).toHaveBeenCalledWith("tauri://error", expect.any(Function));
      });

      mockWindowInstance._fire("tauri://error", { code: 500 });

      await expect(promise).rejects.toThrow("Failed to create template variables window.");
    });

    it("settles only once even if multiple events fire", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledTimes(3);
      });

      const requestId = getCurrentRequestId();
      fireEvent("tauri://destroyed");
      fireEvent(TEMPLATE_VARIABLES_RESOLVED_EVENT, { requestId, values: { name: "Late" } });

      await expect(promise).rejects.toThrow("closed unexpectedly");
    });

    it("ignores resolved events with null payload", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledTimes(3);
      });

      fireEvent(TEMPLATE_VARIABLES_RESOLVED_EVENT, null);

      fireEvent("tauri://destroyed");

      await expect(promise).rejects.toThrow("closed unexpectedly");
    });

    it("resolves with values on resolved event", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledTimes(3);
      });

      fireEvent(TEMPLATE_VARIABLES_RESOLVED_EVENT, { requestId: getCurrentRequestId(), values: { name: "Alice" } });

      const result = await promise;
      expect(result).toEqual({ name: "Alice" });
    });

    it("resolves with null on cancelled event", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledTimes(3);
      });

      fireEvent(TEMPLATE_VARIABLES_CANCELLED_EVENT, { requestId: getCurrentRequestId() });

      const result = await promise;
      expect(result).toBeNull();
    });

    it("ignores lifecycle events with mismatched requestId", async () => {
      const promise = requestTemplateVariablesDetached(["name"]);

      await vi.waitFor(() => {
        expect(mockListen).toHaveBeenCalledTimes(3);
      });

      fireEvent(TEMPLATE_VARIABLES_RESOLVED_EVENT, { requestId: "other", values: { name: "Alice" } });
      fireEvent(TEMPLATE_VARIABLES_CANCELLED_EVENT, { requestId: "other" });

      fireEvent(TEMPLATE_VARIABLES_RESOLVED_EVENT, { requestId: getCurrentRequestId(), values: { name: "Bob" } });

      const result = await promise;
      expect(result).toEqual({ name: "Bob" });
    });

    it("handles getInsertTargetFocusAnchorContext rejection gracefully", async () => {
      mockGetInsertTargetFocusAnchorContext.mockRejectedValue(new Error("API unavailable"));

      const promise = requestTemplateVariablesDetached(["name"]);

      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      expect(WebviewWindow).toHaveBeenCalled();
      const options = (WebviewWindow as any).mock.calls[0][1];
      expect(options.center).toBe(true);

      await cancelAndDestroy();
      await promise;
    });
  });

  describe("TEMPLATE_VARIABLES_RESOLVED_EVENT", () => {
    it("has the correct event name", () => {
      expect(TEMPLATE_VARIABLES_RESOLVED_EVENT).toBe("template-variables://resolved");
    });
  });
});
