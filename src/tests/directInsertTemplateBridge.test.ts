import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDirectInsertTemplateValues } from "../api";
import { useTemplateVariablesStore } from "../store";
import { handleDirectInsertTemplateValuesRequest } from "../utils/directInsertTemplateBridge";
import { requestTemplateVariablesDetached } from "../utils/templateVariablesDetachedDialog";

vi.mock("../api", () => ({ resolveDirectInsertTemplateValues: vi.fn() }));
vi.mock("../utils/templateVariablesDetachedDialog", () => ({ requestTemplateVariablesDetached: vi.fn() }));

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

describe("directInsertTemplateBridge", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    vi.mocked(resolveDirectInsertTemplateValues).mockReset();
    vi.mocked(resolveDirectInsertTemplateValues).mockResolvedValue(undefined);
    // The bridge always requests detached mode. Force the detached call to
    // reject so the store falls back to the inline modal, which these tests
    // drive via setVariableValue/confirm/cancel. The detached→inline fallback
    // itself is covered by useTemplateVariablesStore.test.ts.
    vi.mocked(requestTemplateVariablesDetached).mockReset();
    vi.mocked(requestTemplateVariablesDetached).mockRejectedValue(new Error("detached unavailable in test"));
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    act(() => {
      resetTemplateVariablesStore();
    });
  });

  it("submits resolved template values back to the backend", async () => {
    const pending = handleDirectInsertTemplateValuesRequest({ requestId: "req-1", variables: ["name", "team"] });

    // Let the detached request reject and the store fall back to the inline modal.
    await Promise.resolve();

    expect(useTemplateVariablesStore.getState().isOpen).toBe(true);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", " Alice ");
      store.setVariableValue("team", " Support ");
      store.confirm();
    });

    await pending;

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-1", { name: "Alice", team: "Support" });
  });

  it("reports cancellation when the user dismisses the template request", async () => {
    const pending = handleDirectInsertTemplateValuesRequest({ requestId: "req-2", variables: ["name"] });

    // Let the detached request reject and the store fall back to the inline modal.
    await Promise.resolve();

    act(() => {
      useTemplateVariablesStore.getState().cancel();
    });

    await pending;

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-2", null);
  });

  it("reports bridge errors back to the backend instead of hanging the request", async () => {
    const originalRequestVariables = useTemplateVariablesStore.getState().requestVariables;

    useTemplateVariablesStore.setState({ requestVariables: vi.fn().mockRejectedValue(new Error("bridge failed")) });

    await handleDirectInsertTemplateValuesRequest({ requestId: "req-3", variables: ["name"] });

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-3", null, "bridge failed");

    useTemplateVariablesStore.setState({ requestVariables: originalRequestVariables });
  });
});
