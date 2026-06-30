import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTemplateVariablesStore } from "../store/useTemplateVariablesStore";

const resetTemplateVariablesStore = () => {
  useTemplateVariablesStore.setState({
    activeDialogMode: null,
    isOpen: false,
    variables: [],
    values: {},
    recentValues: {},
    error: null,
    resolver: null,
  });
};

describe("useTemplateVariablesStore", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    act(() => {
      resetTemplateVariablesStore();
    });
  });

  it("deduplicates variables and returns trimmed values on confirm", async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables([" name ", "email", "name", ""]);

    expect(useTemplateVariablesStore.getState().variables).toEqual(["name", "email"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", " Alice ");
      store.setVariableValue("email", " alice@example.com ");
      store.confirm();
    });

    await expect(pending).resolves.toEqual({ name: "Alice", email: "alice@example.com" });
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
  });

  it("allows empty values - they pass through as empty strings", async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables(["name"]);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", "   ");
      store.confirm();
    });

    // Empty values are now allowed - dialog closes with empty string
    expect(useTemplateVariablesStore.getState().error).toBeNull();
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
    await expect(pending).resolves.toEqual({ name: "" });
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

    await expect(first).resolves.toEqual({ name: "Alice" });

    const second = useTemplateVariablesStore.getState().requestVariables(["name", "email"]);
    expect(useTemplateVariablesStore.getState().values).toEqual({ name: "Alice", email: "" });

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", "Draft");
      store.cancel();
    });

    await expect(second).resolves.toBeNull();

    const third = useTemplateVariablesStore.getState().requestVariables(["name"]);
    expect(useTemplateVariablesStore.getState().values).toEqual({ name: "Alice" });

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.confirm();
    });

    await expect(third).resolves.toEqual({ name: "Alice" });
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
