import { beforeEach, describe, expect, it } from "vitest";
import { useInputModeStore } from "../store/useInputModeStore";

beforeEach(() => {
  useInputModeStore.setState({ inputMode: "normal", inputBuffer: "" });
});

describe("useInputModeStore — setters", () => {
  it("sets input mode", () => {
    useInputModeStore.getState().setInputMode("locate");
    expect(useInputModeStore.getState().inputMode).toBe("locate");
  });

  it("sets input buffer", () => {
    useInputModeStore.getState().setInputBuffer("abc");
    expect(useInputModeStore.getState().inputBuffer).toBe("abc");
  });
});
