import { describe, expect, it } from "vitest";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";

describe("keyboardTarget utils", () => {
  it("returns false for null target", () => {
    expect(shouldIgnoreKeyboardTarget(null)).toBe(false);
  });

  it("returns false for non-HTMLElement targets", () => {
    const textNode = document.createTextNode("test");
    expect(shouldIgnoreKeyboardTarget(textNode)).toBe(false);
  });

  it("ignores INPUT elements", () => {
    const input = document.createElement("input");
    expect(shouldIgnoreKeyboardTarget(input)).toBe(true);
  });

  it("ignores TEXTAREA elements", () => {
    const textarea = document.createElement("textarea");
    expect(shouldIgnoreKeyboardTarget(textarea)).toBe(true);
  });

  it("ignores contenteditable elements", () => {
    const div = document.createElement("div");
    div.contentEditable = "true";
    expect(shouldIgnoreKeyboardTarget(div)).toBe(true);
  });

  it("does not ignore regular div elements", () => {
    const div = document.createElement("div");
    expect(shouldIgnoreKeyboardTarget(div)).toBe(false);
  });

  it("ignores elements inside dialog when blockIfInsideDialog is true", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const button = document.createElement("button");
    dialog.appendChild(button);
    document.body.appendChild(dialog);

    expect(shouldIgnoreKeyboardTarget(button, { blockIfInsideDialog: true })).toBe(true);
    expect(shouldIgnoreKeyboardTarget(button, { blockIfInsideDialog: false })).toBe(false);

    document.body.removeChild(dialog);
  });

  it("does not ignore elements outside dialog", () => {
    const button = document.createElement("button");
    expect(shouldIgnoreKeyboardTarget(button, { blockIfInsideDialog: true })).toBe(false);
  });

  it("supports custom blocked tags", () => {
    const select = document.createElement("select");
    expect(shouldIgnoreKeyboardTarget(select)).toBe(false);
    expect(shouldIgnoreKeyboardTarget(select, { blockedTags: ["INPUT", "SELECT"] })).toBe(true);
  });

  it("handles blocked tags case-insensitively", () => {
    const input = document.createElement("input");
    expect(shouldIgnoreKeyboardTarget(input, { blockedTags: ["input", "textarea"] })).toBe(true);
  });
});
