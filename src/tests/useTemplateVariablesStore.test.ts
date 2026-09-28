import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestTemplateVariablesDetached, waitForDetachedWindowClose } from "../utils/templateVariablesDetachedDialog";
import { useTemplateVariablesStore } from "../store/useTemplateVariablesStore";

vi.mock("../utils/templateVariablesDetachedDialog", () => ({
  requestTemplateVariablesDetached: vi.fn(),
  waitForDetachedWindowClose: vi.fn().mockResolvedValue(undefined),
}));

const resetTemplateVariablesStore = () => {
  useTemplateVariablesStore.setState({ isOpen: false, variables: [], values: {}, recentValues: {}, resolver: null });
};

describe("useTemplateVariablesStore", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    vi.mocked(requestTemplateVariablesDetached).mockReset();
    vi.mocked(waitForDetachedWindowClose).mockResolvedValue(undefined);
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    act(() => {
      resetTemplateVariablesStore();
    });
  });

  it("deduplicates variables and preserves whitespace in values on confirm", async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables([" name ", "email", "name", ""]);

    expect(useTemplateVariablesStore.getState().variables).toEqual(["name", "email"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", " Alice ");
      store.setVariableValue("email", " alice@example.com ");
      store.confirm();
    });

    // P2-1 fix: values are not trimmed — whitespace is preserved.
    await expect(pending).resolves.toEqual({ name: " Alice ", email: " alice@example.com " });
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
  });

  it("allows empty and whitespace-only values - they pass through as-is", async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables(["name"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", "   ");
      store.confirm();
    });

    // P2-1 fix: whitespace-only values are preserved, not trimmed to empty.
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
    await expect(pending).resolves.toEqual({ name: "   " });
  });

  it("returns null when user cancels", async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables(["team"]);

    act(() => {
      useTemplateVariablesStore.getState().cancel();
    });

    await expect(pending).resolves.toBeNull();
  });

  it("prefills the next inline request from the most recent confirmed values only", async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(["name"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", " Alice ");
      store.confirm();
    });

    await expect(first).resolves.toEqual({ name: " Alice " });

    const second = useTemplateVariablesStore.getState().requestVariables(["name", "email"]);
    expect(useTemplateVariablesStore.getState().values).toEqual({ name: " Alice ", email: "" });

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", "Draft");
      store.cancel();
    });

    await expect(second).resolves.toBeNull();

    const third = useTemplateVariablesStore.getState().requestVariables(["name"]);
    expect(useTemplateVariablesStore.getState().values).toEqual({ name: " Alice " });

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.confirm();
    });

    await expect(third).resolves.toEqual({ name: " Alice " });
  });

  it("shares the most recent confirmed values with detached requests", async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(["name", "tone"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", " Alice ");
      store.setVariableValue("tone", " Friendly ");
      store.confirm();
    });

    await expect(first).resolves.toEqual({ name: " Alice ", tone: " Friendly " });

    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ tone: "  Formal  ", name: "Alice" });

    const detached = useTemplateVariablesStore
      .getState()
      .requestVariables(["tone"], { requestId: "req-1", signal: new AbortController().signal });

    expect(vi.mocked(requestTemplateVariablesDetached)).toHaveBeenCalledWith({
      requestId: "req-1",
      variables: ["tone"],
      initialValues: { tone: " Friendly " },
      signal: expect.any(AbortSignal),
    });
    await expect(detached).resolves.toEqual({ tone: "  Formal  " });
  });

  it("rejects when detached request fails instead of falling back to an invisible inline modal", async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(["tone"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("tone", " Friendly ");
      store.confirm();
    });

    await expect(first).resolves.toEqual({ tone: " Friendly " });

    vi.mocked(requestTemplateVariablesDetached).mockRejectedValueOnce(new Error("detached failed"));

    const failedPending = useTemplateVariablesStore
      .getState()
      .requestVariables(["tone", "name"], { requestId: "req-2", signal: new AbortController().signal });

    await expect(failedPending).rejects.toThrow("detached failed");

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[TemplateVariablesStore] Detached template variables window failed:",
      "detached failed",
    );
    // No inline modal opens during direct-insert (main window hidden); the
    // error propagates to the bridge, which reports it to the backend.
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
    // recentValues must be preserved (failed request doesn't corrupt state).
    expect(useTemplateVariablesStore.getState().recentValues).toEqual({ tone: " Friendly " });
  });

  it("propagates failed close confirmation after a detached request is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    vi.mocked(requestTemplateVariablesDetached).mockRejectedValueOnce(
      Object.assign(new Error("Template request ended."), { name: "AbortError" }),
    );
    vi.mocked(waitForDetachedWindowClose).mockRejectedValueOnce(new Error("Template variables window did not close."));

    await expect(
      useTemplateVariablesStore
        .getState()
        .requestVariables(["name"], { requestId: "req-close", signal: controller.signal }),
    ).rejects.toThrow("Template variables window did not close.");
    expect(waitForDetachedWindowClose).toHaveBeenCalledWith("req-close");
  });

  it("accepts whitespace-only values from detached dialog - they are preserved as-is", async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(["tone"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("tone", " Friendly ");
      store.confirm();
    });

    await expect(first).resolves.toEqual({ tone: " Friendly " });

    // P2-1 fix: whitespace-only values are preserved, not trimmed.
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ tone: "  Formal  ", name: "   " });

    const detached = useTemplateVariablesStore
      .getState()
      .requestVariables(["tone", "name"], { requestId: "req-3", signal: new AbortController().signal });
    await Promise.resolve();

    // No error - whitespace values are allowed
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
    await expect(detached).resolves.toEqual({ tone: "  Formal  ", name: "   " });
    expect(useTemplateVariablesStore.getState().recentValues).toEqual({ tone: "  Formal  ", name: "   " });
  });

  it("cancels previous pending request when a new request starts", async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(["first"]);
    const second = useTemplateVariablesStore.getState().requestVariables(["second"]);

    await expect(first).resolves.toBeNull();

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("second", "value");
      store.confirm();
    });

    await expect(second).resolves.toEqual({ second: "value" });
  });
});
