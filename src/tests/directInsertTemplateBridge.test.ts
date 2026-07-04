import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDirectInsertTemplateValues } from "../api";
import { useTemplateVariablesStore } from "../store";
import { handleDirectInsertTemplateValuesRequest } from "../utils/directInsertTemplateBridge";
import { requestTemplateVariablesDetached } from "../utils/templateVariablesDetachedDialog";
import { EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED } from "../constants/tauriEvents";
import type { TemplateValues } from "../api";

vi.mock("../api", () => ({ resolveDirectInsertTemplateValues: vi.fn() }));
vi.mock("../utils/templateVariablesDetachedDialog", () => ({
  requestTemplateVariablesDetached: vi.fn(),
  closeExistingDialogWindow: vi.fn(),
}));

const resetTemplateVariablesStore = () => {
  useTemplateVariablesStore.setState({
    activeDialogMode: null,
    isOpen: false,
    variables: [],
    values: {},
    recentValues: {},
    error: null,
    resolver: null,
    inflightDetached: false,
  });
};

describe("directInsertTemplateBridge", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    vi.mocked(resolveDirectInsertTemplateValues).mockReset();
    vi.mocked(resolveDirectInsertTemplateValues).mockResolvedValue(undefined);
    vi.mocked(requestTemplateVariablesDetached).mockReset();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    act(() => {
      resetTemplateVariablesStore();
    });
  });

  it("submits resolved template values back to the backend via the detached dialog", async () => {
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ name: " Alice ", team: " Support " });

    await handleDirectInsertTemplateValuesRequest({ requestId: "req-1", variables: ["name", "team"] });

    expect(requestTemplateVariablesDetached).toHaveBeenCalledWith(["name", "team"], expect.any(Object));
    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-1", { name: " Alice ", team: " Support " });
    // The inline modal never opens on the direct-insert path.
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
  });

  it("reports cancellation when the user dismisses the detached template request", async () => {
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce(null);

    await handleDirectInsertTemplateValuesRequest({ requestId: "req-2", variables: ["name"] });

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-2", null);
  });

  it("reports detached failures back to the backend instead of hanging the request", async () => {
    vi.mocked(requestTemplateVariablesDetached).mockRejectedValueOnce(new Error("detached failed"));

    await handleDirectInsertTemplateValuesRequest({ requestId: "req-3", variables: ["name"] });

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-3", null, "detached failed");
  });

  it("swallows secondary resolve failure and dispatches bridge-disconnected event when both IPC calls fail", async () => {
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ name: "Alice" });
    vi.mocked(resolveDirectInsertTemplateValues)
      .mockRejectedValueOnce(new Error("ipc down"))
      .mockRejectedValueOnce(new Error("ipc down 2"));

    const eventSpy = vi.fn();
    window.addEventListener(EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED, eventSpy);

    try {
      await expect(
        handleDirectInsertTemplateValuesRequest({ requestId: "req-4", variables: ["name"] }),
      ).resolves.toBeUndefined();

      // H4: structured error log replaces the old string-only message.
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining("Both resolve and error-report IPC calls failed; pending job is orphaned"),
        expect.objectContaining({ requestId: "req-4", originalError: "ipc down" }),
      );

      // H4: a termination event is dispatched so app-level listeners can
      // surface a recovery prompt (per ADR-0004, this is an event, not a timer).
      expect(eventSpy).toHaveBeenCalledTimes(1);
      const detail = (eventSpy.mock.calls[0][0] as CustomEvent).detail;
      expect(detail).toEqual({ requestId: "req-4", lastError: "ipc down" });
    } finally {
      window.removeEventListener(EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED, eventSpy);
    }
  });

  it("skips duplicate request IDs while the first call is still in-flight (dedup guard)", async () => {
    // Create a controllable promise for the detached dialog so the first call
    // stays in-flight while we trigger the second.
    let resolveDetached!: (value: TemplateValues | null) => void;
    const detachedPromise = new Promise<TemplateValues | null>((resolve) => {
      resolveDetached = resolve;
    });
    vi.mocked(requestTemplateVariablesDetached).mockReturnValueOnce(detachedPromise);

    // Start the first call — it will hang on the detached dialog.
    const firstCall = handleDirectInsertTemplateValuesRequest({ requestId: "req-dedup", variables: ["name"] });
    // Let microtasks settle so the first call reaches requestTemplateVariablesDetached.
    await vi.waitFor(() => {
      expect(requestTemplateVariablesDetached).toHaveBeenCalledTimes(1);
    });

    // While the first call is in-flight, attempt a second call with the same requestId.
    await handleDirectInsertTemplateValuesRequest({ requestId: "req-dedup", variables: ["name"] });

    // The second call should have been skipped — requestTemplateVariablesDetached
    // should still only have been called once.
    expect(requestTemplateVariablesDetached).toHaveBeenCalledTimes(1);

    // Resolve the first call.
    resolveDetached({ name: "Alice" });
    await firstCall;

    // Only one resolve call should have happened (from the first call).
    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledTimes(1);
    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-dedup", { name: "Alice" });
  });

  it("allows the same request ID to be processed again after the first call completes", async () => {
    // First call completes normally.
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ name: "Alice" });
    await handleDirectInsertTemplateValuesRequest({ requestId: "req-reuse", variables: ["name"] });
    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-reuse", { name: "Alice" });

    // Second call with the same requestId should also be processed (dedup set
    // was cleaned up in the finally block).
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ name: "Bob" });
    await handleDirectInsertTemplateValuesRequest({ requestId: "req-reuse", variables: ["name"] });
    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-reuse", { name: "Bob" });
  });
});
