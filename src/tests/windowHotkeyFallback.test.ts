import { describe, it, expect } from "vitest";
import { isWindowHotkeyKeyboardCandidate, windowMouseHotkeyCode } from "../lib/windowHotkeyFallback";

function keyboardEvent(code: string, key = code): KeyboardEvent {
  return { code, key } as KeyboardEvent;
}

describe("windowHotkeyFallback", () => {
  it("isWindowHotkeyKeyboardCandidate forwards letter hotkeys", () => {
    expect(isWindowHotkeyKeyboardCandidate(keyboardEvent("KeyK", "k"))).toBe(true);
  });

  it("isWindowHotkeyKeyboardCandidate forwards CapsLock hotkeys", () => {
    expect(isWindowHotkeyKeyboardCandidate(keyboardEvent("CapsLock"))).toBe(true);
  });

  it("isWindowHotkeyKeyboardCandidate forwards function key hotkeys", () => {
    expect(isWindowHotkeyKeyboardCandidate(keyboardEvent("F12"))).toBe(true);
  });

  it("isWindowHotkeyKeyboardCandidate forwards numpad digit hotkeys", () => {
    expect(isWindowHotkeyKeyboardCandidate(keyboardEvent("Numpad7"))).toBe(true);
  });

  it("windowMouseHotkeyCode maps forward/back mouse buttons", () => {
    expect(windowMouseHotkeyCode(3)).toBe("Mouse4");
    expect(windowMouseHotkeyCode(4)).toBe("Mouse5");
  });

  it("windowMouseHotkeyCode ignores primary mouse button", () => {
    expect(windowMouseHotkeyCode(0)).toBeNull();
  });
});
