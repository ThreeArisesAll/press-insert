import { act } from "./testUtils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDirectInsertTemplateValues } from "../api";
import { useTemplateVariablesStore } from "../store";
import { handleDirectInsertTemplateValuesRequest } from "../utils/directInsertTemplateBridge";
import { requestTemplateVariablesDetached } from "../utils/templateVariablesDetachedDialog";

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
    expect(resolveDirectInsertTemplateValues).toHaveBeenCalledWith("req-1", { name: "Alice", team: "Support" });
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

  it("swallows secondary resolve failure without producing an unhandled rejection", async () => {
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({ name: "Alice" });
    vi.mocked(resolveDirectInsertTemplateValues)
      .mockRejectedValueOnce(new Error("ipc down"))
      .mockRejectedValueOnce(new Error("ipc down 2"));

    await expect(
      handleDirectInsertTemplateValuesRequest({ requestId: "req-4", variables: ["name"] }),
    ).resolves.toBeUndefined();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("Failed to report template values error to backend"),
      expect.any(Error),
    );
  });
});
