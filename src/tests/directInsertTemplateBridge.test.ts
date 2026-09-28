import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DirectInsertTemplateValuesRequest, TemplateValues } from "../api";
import {
  EVENT_PI_LOOKUP_FAILED,
  EVENT_PI_TEMPLATE_REQUEST_EXPIRED,
  EVENT_PI_TEMPLATE_VALUES_REQUESTED,
} from "../constants/tauriEvents";
import { startDirectInsertTemplateRequests } from "../utils/directInsertTemplateBridge";

type EventHandler = (event: { payload: any }) => void;
type Prompt = {
  requestId: string;
  signal: AbortSignal;
  resolve: (values: TemplateValues | null) => void;
  reject: (error: Error) => void;
};

const listeners = new Map<string, Set<EventHandler>>();
const mockListen = vi.fn();
const mockCheckPending = vi.fn();
const mockResolve = vi.fn();
const mockRequestVariables = vi.fn();
const mockEnqueue = vi.fn();
const mockPlaySound = vi.fn();
const mockCloseExisting = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({ listen: (...args: unknown[]) => mockListen(...args) }));
vi.mock("../api", () => ({
  checkPendingTemplateRequests: (...args: unknown[]) => mockCheckPending(...args),
  resolveDirectInsertTemplateValues: (...args: unknown[]) => mockResolve(...args),
}));
vi.mock("../store", () => ({
  useTemplateVariablesStore: {
    getState: () => ({ requestVariables: (...args: unknown[]) => mockRequestVariables(...args) }),
  },
  useNotificationStore: { getState: () => ({ enqueue: (...args: unknown[]) => mockEnqueue(...args) }) },
}));
vi.mock("../utils/sound", () => ({ playSound: (...args: unknown[]) => mockPlaySound(...args) }));
vi.mock("../utils/templateVariablesDetachedDialog", () => ({
  closeExistingDialogWindow: (...args: unknown[]) => mockCloseExisting(...args),
  TemplateVariablesWindowCloseError: class TemplateVariablesWindowCloseError extends Error {
    constructor() {
      super("Template variables window did not close.");
    }
  },
}));
import { TemplateVariablesWindowCloseError } from "../utils/templateVariablesDetachedDialog";

const request = (requestId: string): DirectInsertTemplateValuesRequest => ({ requestId, variables: ["name"] });
const fire = (event: string, payload: unknown = null): void => {
  listeners.get(event)?.forEach((handler) => handler({ payload }));
};
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

describe("Direct Insert template request handoff", () => {
  let pending: DirectInsertTemplateValuesRequest[];
  let prompts: Prompt[];
  let stop: (() => void) | null;
  let abortGate: Promise<void> | null;

  beforeEach(() => {
    vi.clearAllMocks();
    listeners.clear();
    pending = [];
    prompts = [];
    stop = null;
    abortGate = null;
    mockListen.mockImplementation(async (event: string, handler: EventHandler) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(handler);
      return () => listeners.get(event)?.delete(handler);
    });
    mockCheckPending.mockImplementation(async () => pending);
    mockResolve.mockResolvedValue(undefined);
    mockCloseExisting.mockResolvedValue(undefined);
    mockRequestVariables.mockImplementation(
      (_variables: string[], context: { requestId: string; signal: AbortSignal }) => {
        const task = deferred<TemplateValues | null>();
        const prompt: Prompt = {
          requestId: context.requestId,
          signal: context.signal,
          resolve: task.resolve,
          reject: task.reject,
        };
        prompts.push(prompt);
        context.signal.addEventListener(
          "abort",
          () => {
            if (abortGate) {
              void abortGate.then(() => task.reject(new Error("aborted")), task.reject);
            } else {
              task.reject(new Error("aborted"));
            }
          },
          { once: true },
        );
        return task.promise;
      },
    );
  });

  afterEach(() => {
    stop?.();
  });

  const start = async () => {
    stop = await startDirectInsertTemplateRequests();
  };

  it("subscribes to request, expiry and failure before checking the pending snapshot", async () => {
    pending = [request("A")];
    mockCheckPending.mockImplementation(async () => {
      expect([...listeners.keys()]).toEqual([
        EVENT_PI_TEMPLATE_REQUEST_EXPIRED,
        EVENT_PI_TEMPLATE_VALUES_REQUESTED,
        EVENT_PI_LOOKUP_FAILED,
      ]);
      return pending;
    });

    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(prompts[0].requestId).toBe("A");
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("closes an orphaned fixed-label window after an empty startup snapshot", async () => {
    await start();
    await vi.waitFor(() => expect(mockCloseExisting).toHaveBeenCalledTimes(1));
    expect(prompts).toHaveLength(0);
  });

  it("observes expiry while request-listener registration is still pending", async () => {
    const registration = deferred<() => void>();
    mockListen.mockImplementation(async (event: string, handler: EventHandler) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(handler);
      if (event === EVENT_PI_TEMPLATE_VALUES_REQUESTED) return registration.promise;
      return () => listeners.get(event)?.delete(handler);
    });
    const startup = startDirectInsertTemplateRequests();
    await vi.waitFor(() => expect(listeners.has(EVENT_PI_TEMPLATE_REQUEST_EXPIRED)).toBe(true));
    fire(EVENT_PI_TEMPLATE_REQUEST_EXPIRED, { requestId: "A" });
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockCheckPending).not.toHaveBeenCalled();
    registration.resolve(() => listeners.get(EVENT_PI_TEMPLATE_VALUES_REQUESTED)?.clear());
    stop = await startup;
    await vi.waitFor(() => expect(mockCheckPending).toHaveBeenCalled());
  });

  it("submits confirmed values once with the original backend request ID", async () => {
    pending = [request("A")];
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));

    prompts[0].resolve({ name: " Alice " });
    await vi.waitFor(() => expect(mockResolve).toHaveBeenCalledWith("A", { name: " Alice " }, undefined));
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("A"));
    await vi.waitFor(() => expect(mockCheckPending).toHaveBeenCalledTimes(2));
    expect(prompts).toHaveLength(1);
    expect(mockResolve).toHaveBeenCalledTimes(1);
  });

  it("opens B even when A's resolution IPC never completes", async () => {
    pending = [request("A")];
    mockResolve.mockImplementationOnce(() => new Promise<void>(() => {}));
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    prompts[0].resolve({ name: "Alice" });
    await vi.waitFor(() => expect(mockResolve).toHaveBeenCalledWith("A", { name: "Alice" }, undefined));

    pending = [request("B")];
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("B"));
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1].requestId).toBe("B");
    expect(prompts[1].signal.aborted).toBe(false);
  });

  it("distinguishes explicit cancellation from an unexpected window failure", async () => {
    pending = [request("A")];
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    prompts[0].resolve(null);
    await vi.waitFor(() => expect(mockResolve).toHaveBeenCalledWith("A", null, undefined));

    pending = [request("B")];
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("B"));
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    prompts[1].reject(new Error("Template variables window closed unexpectedly."));
    await vi.waitFor(() =>
      expect(mockResolve).toHaveBeenCalledWith("B", null, "Template variables window closed unexpectedly."),
    );
  });

  it("discards a stale snapshot when a newer request event arrives during the read", async () => {
    const firstRead = deferred<DirectInsertTemplateValuesRequest[]>();
    mockCheckPending.mockImplementationOnce(() => firstRead.promise).mockImplementation(async () => pending);
    await start();
    await vi.waitFor(() => expect(mockCheckPending).toHaveBeenCalledTimes(1));

    pending = [request("B")];
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("B"));
    firstRead.resolve([request("A")]);
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(prompts[0].requestId).toBe("B");
  });

  it("waits for A to close before opening B and ignores A's late expiry", async () => {
    pending = [request("A")];
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const close = deferred<void>();
    abortGate = close.promise;

    pending = [request("B")];
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("B"));
    await vi.waitFor(() => expect(prompts[0].signal.aborted).toBe(true));
    expect(prompts).toHaveLength(1);

    close.resolve();
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    fire(EVENT_PI_TEMPLATE_REQUEST_EXPIRED, { requestId: "A" });
    expect(prompts[1].signal.aborted).toBe(false);
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("ends only the matching expired request, shows one error, and never resolves it", async () => {
    pending = [request("A")];
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));

    pending = [];
    fire(EVENT_PI_TEMPLATE_REQUEST_EXPIRED, { requestId: "A" });
    await vi.waitFor(() => expect(prompts[0].signal.aborted).toBe(true));
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("reports expiry even before the first pending snapshot has completed", async () => {
    const firstRead = deferred<DirectInsertTemplateValuesRequest[]>();
    mockCheckPending.mockImplementationOnce(() => firstRead.promise).mockImplementation(async () => []);
    await start();
    await vi.waitFor(() => expect(mockCheckPending).toHaveBeenCalledTimes(1));

    fire(EVENT_PI_TEMPLATE_REQUEST_EXPIRED, { requestId: "A" });
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockPlaySound).toHaveBeenCalledTimes(1);
    firstRead.resolve([request("A")]);
    await vi.waitFor(() => expect(mockCheckPending).toHaveBeenCalledTimes(2));
    expect(prompts).toHaveLength(0);
  });

  it("uses lookup failure only to requery, keeping A when it is still pending", async () => {
    pending = [request("A")];
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    fire(EVENT_PI_LOOKUP_FAILED, "unrelated failure");
    await vi.waitFor(() => expect(mockCheckPending).toHaveBeenCalledTimes(2));
    expect(prompts[0].signal.aborted).toBe(false);

    // B replaced A in the backend but its requested event failed to emit.
    pending = [];
    fire(EVENT_PI_LOOKUP_FAILED, "B event failed");
    await vi.waitFor(() => expect(prompts[0].signal.aborted).toBe(true));
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("reports B's failed label preflight after A close fails, then allows a later request", async () => {
    pending = [request("A")];
    await start();
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const close = deferred<void>();
    abortGate = close.promise;
    pending = [request("B")];
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("B"));
    await vi.waitFor(() => expect(prompts[0].signal.aborted).toBe(true));
    expect(prompts).toHaveLength(1);

    mockRequestVariables.mockRejectedValueOnce(new TemplateVariablesWindowCloseError());
    close.reject(new TemplateVariablesWindowCloseError());
    await vi.waitFor(() =>
      expect(mockResolve).toHaveBeenCalledWith("B", null, "Template variables window did not close."),
    );
    expect(prompts).toHaveLength(1);
    expect(mockResolve).not.toHaveBeenCalledWith("A", expect.anything(), expect.anything());

    pending = [request("C")];
    fire(EVENT_PI_TEMPLATE_VALUES_REQUESTED, request("C"));
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1].requestId).toBe("C");
  });
});
