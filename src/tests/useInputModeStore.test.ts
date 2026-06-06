import { beforeEach, describe, expect, it } from "vitest";
import { useInputModeStore } from "../store/useInputModeStore";

beforeEach(() => {
  useInputModeStore.setState({ inputMode: "normal", inputBuffer: "", isLocateMode: false });
});

// ---------------------------------------------------------------------------
// Simple setters
// ---------------------------------------------------------------------------
describe("useInputModeStore — setters", () => {
  it("sets input mode", () => {
    useInputModeStore.getState().setInputMode("combo");
    expect(useInputModeStore.getState().inputMode).toBe("combo");
  });

  it("sets input buffer", () => {
    useInputModeStore.getState().setInputBuffer("abc");
    expect(useInputModeStore.getState().inputBuffer).toBe("abc");
  });

  it("sets locate mode", () => {
    useInputModeStore.getState().setIsLocateMode(true);
    expect(useInputModeStore.getState().isLocateMode).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// appendInputBuffer / backspaceInputBuffer / clearInputBuffer
// ---------------------------------------------------------------------------
describe("useInputModeStore — buffer operations", () => {
  it("appends characters to buffer", () => {
    useInputModeStore.getState().appendInputBuffer("a");
    useInputModeStore.getState().appendInputBuffer("b");
    expect(useInputModeStore.getState().inputBuffer).toBe("ab");
  });

  it("removes last character from buffer", () => {
    useInputModeStore.getState().setInputBuffer("abc");
    useInputModeStore.getState().backspaceInputBuffer();
    expect(useInputModeStore.getState().inputBuffer).toBe("ab");
  });

  it("handles backspace on empty buffer gracefully", () => {
    useInputModeStore.getState().backspaceInputBuffer();
    expect(useInputModeStore.getState().inputBuffer).toBe("");
  });

  it("clears buffer", () => {
    useInputModeStore.getState().setInputBuffer("abc");
    useInputModeStore.getState().clearInputBuffer();
    expect(useInputModeStore.getState().inputBuffer).toBe("");
  });
});

// ---------------------------------------------------------------------------
// resetInputState — intentionally does NOT reset isLocateMode
// ---------------------------------------------------------------------------
describe("useInputModeStore — resetInputState", () => {
  it("resets inputMode to normal and clears buffer", () => {
    useInputModeStore.getState().setInputMode("combo");
    useInputModeStore.getState().setInputBuffer("abc");

    useInputModeStore.getState().resetInputState();

    expect(useInputModeStore.getState().inputMode).toBe("normal");
    expect(useInputModeStore.getState().inputBuffer).toBe("");
  });

  it("does NOT reset isLocateMode", () => {
    useInputModeStore.getState().setIsLocateMode(true);

    useInputModeStore.getState().resetInputState();

    expect(useInputModeStore.getState().isLocateMode).toBe(true);
  });
});
