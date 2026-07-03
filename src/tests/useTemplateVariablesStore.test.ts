import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeExistingDialogWindow, requestTemplateVariablesDetached } from "../utils/templateVariablesDetachedDialog";
import { useTemplateVariablesStore } from "../store/useTemplateVariablesStore";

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

describe("useTemplateVariablesStore", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    vi.mocked(requestTemplateVariablesDetached).mockReset();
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
    expect(useTemplateVariablesStore.getState().error).toBeNull();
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

    const detached = useTemplateVariablesStore.getState().requestVariables(["tone"], "detached");

    expect(vi.mocked(requestTemplateVariablesDetached)).toHaveBeenCalledWith(["tone"], { tone: " Friendly " });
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

    const failedPending = useTemplateVariablesStore.getState().requestVariables(["tone", "name"], "detached");

    await expect(failedPending).rejects.toThrow("detached failed");

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[TemplateVariablesStore] Detached template variables window failed:",
      "detached failed",
    );
    // No inline modal opens during direct-insert (main window hidden); the
    // error propagates to the bridge, which reports it to the backend.
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
    expect(useTemplateVariablesStore.getState().inflightDetached).toBe(false);
    // recentValues must be preserved (failed request doesn't corrupt state).
    expect(useTemplateVariablesStore.getState().recentValues).toEqual({ tone: " Friendly " });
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

    const detached = useTemplateVariablesStore.getState().requestVariables(["tone", "name"], "detached");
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

  it("cancelInflightDetached closes the detached popup when backend gives up", async () => {
    vi.mocked(closeExistingDialogWindow).mockResolvedValue(undefined);
    useTemplateVariablesStore.setState({ inflightDetached: false });
    useTemplateVariablesStore.getState().cancelInflightDetached();
    expect(vi.mocked(closeExistingDialogWindow)).not.toHaveBeenCalled();

    useTemplateVariablesStore.setState({ inflightDetached: true });
    useTemplateVariablesStore.getState().cancelInflightDetached();
    expect(vi.mocked(closeExistingDialogWindow)).toHaveBeenCalledTimes(1);
  });
});
