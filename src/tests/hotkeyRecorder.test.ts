import { describe, it, expect } from "vitest";
import { createHotkeyRecorderState, orderHotkeyCodes, updateHotkeyRecorderState } from "../lib/hotkeyRecorder";

describe("hotkeyRecorder", () => {
  function apply(state = createHotkeyRecorderState(), code: string, pressed: boolean) {
    return updateHotkeyRecorderState(state, code, pressed);
  }

  it("tracks and commits a single key press", () => {
    let result = apply(undefined, "ControlLeft", true);
    expect(result.state.draftCodes).toEqual(["ControlLeft"]);
    expect(result.commitCodes).toBeNull();

    result = apply(result.state, "ControlLeft", false);
    expect(result.commitCodes).toEqual(["ControlLeft"]);

    result = apply(createHotkeyRecorderState(), "KeyK", true);
    expect(result.state.draftCodes).toEqual(["KeyK"]);
    expect(result.commitCodes).toBeNull();
  });

  it("records keyboard combo and commits on final release", () => {
    let result = apply(undefined, "ControlLeft", true);
    result = apply(result.state, "KeyK", true);
    expect(result.state.draftCodes).toEqual(["ControlLeft", "KeyK"]);

    result = apply(result.state, "ControlLeft", false);
    expect(result.commitCodes).toBeNull();
    expect(result.state.draftCodes).toEqual(["ControlLeft", "KeyK"]);

    result = apply(result.state, "KeyK", false);
    expect(result.commitCodes).toEqual(["ControlLeft", "KeyK"]);
    expect(result.state).toEqual(createHotkeyRecorderState());
  });

  it("tracks mouse button as draft", () => {
    let result = apply(undefined, "Mouse4", true);
    expect(result.state.draftCodes).toEqual(["Mouse4"]);
    expect(result.commitCodes).toBeNull();

    result = apply(result.state, "ControlLeft", true);
    expect(result.state.draftCodes).toEqual(["ControlLeft", "Mouse4"]);
    expect(result.commitCodes).toBeNull();

    result = apply(result.state, "Mouse4", false);
    expect(result.commitCodes).toBeNull();

    result = apply(result.state, "ControlLeft", false);
    expect(result.commitCodes).toEqual(["ControlLeft", "Mouse4"]);
  });

  it("commits mouse-last combo after mouse release", () => {
    let result = apply(undefined, "ControlLeft", true);
    result = apply(result.state, "Mouse5", true);
    expect(result.state.draftCodes).toEqual(["ControlLeft", "Mouse5"]);

    result = apply(result.state, "ControlLeft", false);
    expect(result.commitCodes).toBeNull();

    result = apply(result.state, "Mouse5", false);
    expect(result.commitCodes).toEqual(["ControlLeft", "Mouse5"]);
  });

  it("orderHotkeyCodes orders mouse after modifiers", () => {
    expect(orderHotkeyCodes(["Mouse4", "ControlLeft"])).toEqual(["ControlLeft", "Mouse4"]);
  });
});
