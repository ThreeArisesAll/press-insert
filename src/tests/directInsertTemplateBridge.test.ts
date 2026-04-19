import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDirectInsertTemplateValues } from "../api/tauri";
import { useTemplateVariablesStore } from "../store";
import { handleDirectInsertTemplateValuesRequest } from "../utils/directInsertTemplateBridge";

vi.mock("../api/tauri", () => ({
  resolveDirectInsertTemplateValues: vi.fn(),
}));

const resetTemplateVariablesStore = () => {
  useTemplateVariablesStore.setState({
    dialogMode: "inline",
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
  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    vi.mocked(resolveDirectInsertTemplateValues).mockReset();
    vi.mocked(resolveDirectInsertTemplateValues).mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
  });

  it("submits resolved template values back to the backend", async () => {
    const pending = handleDirectInsertTemplateValuesRequest({
      requestId: "req-1",
      variables: ["name", "team"],
    });

    expect(useTemplateVariablesStore.getState().isOpen).toBe(true);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue("name", " Alice ");
      store.setVariableValue("team", " Support ");
      store.confirm();
    });

    await pending;

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-1", {
      name: "Alice",
      team: "Support",
    });
  });

  it("reports cancellation when the user dismisses the template request", async () => {
    const pending = handleDirectInsertTemplateValuesRequest({
      requestId: "req-2",
      variables: ["name"],
    });

    act(() => {
      useTemplateVariablesStore.getState().cancel();
    });

    await pending;

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-2", null);
  });

  it("reports bridge errors back to the backend instead of hanging the request", async () => {
    const originalRequestVariables = useTemplateVariablesStore.getState().requestVariables;

    useTemplateVariablesStore.setState({
      requestVariables: vi.fn().mockRejectedValue(new Error("bridge failed")),
    });

    await handleDirectInsertTemplateValuesRequest({
      requestId: "req-3",
      variables: ["name"],
    });

    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-3", null, "bridge failed");

    useTemplateVariablesStore.setState({
      requestVariables: originalRequestVariables,
    });
  });
});
