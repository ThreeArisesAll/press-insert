/**
 * Unit tests for combo insert key sub-handlers
 *
 * Sub-handlers were extracted from useComboInsert.handleKeyDown to reduce
 * its cyclomatic complexity. These tests verify each sub-handler in
 * isolation, while the existing useComboInsert.stateMachine tests cover
 * the integrated dispatcher behavior.
 */

import { asContentId, asLibraryId } from "../types";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { MutableRefObject } from "react";
import {
  buildComboKeyContext,
  executeInsertFromTemplate,
  handleArrowKey,
  handleBackspaceKey,
  handleDigitKey,
  handleEnterKey,
  handleEscapeKey,
  handlePlusKey,
  handleSeparatorKey,
  shouldHandleActivation,
  type AppInputMode,
  type ComboInsertCallbacks,
  type ComboKeyHandlerContext,
} from "../hooks/comboInsertKeyHandlers";
import { useComboStore } from "../store/useComboStore";
import { useInputModeStore } from "../store/useInputModeStore";
import type { ComboState } from "../store/useComboStore";

const mockResolveTemplateValuesForText = vi.fn();
const mockPlaySound = vi.fn();
const mockStopGlobalKeydownDispatch = vi.fn();

vi.mock("../utils/templateInsert", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/templateInsert")>();
  return { ...actual, resolveTemplateValuesForText: (...args: unknown[]) => mockResolveTemplateValuesForText(...args) };
});

vi.mock("../utils/sound", () => ({
  playSound: (...args: unknown[]) => mockPlaySound(...args),
  getLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../hooks/useGlobalKeydown", () => ({
  stopGlobalKeydownDispatch: (...args: unknown[]) => mockStopGlobalKeydownDispatch(...args),
}));

interface BufferMock {
  getCurrentBuffer: () => string;
  setBuffer: (v: string) => void;
}

function makeBuffer(initialValue: string = ""): BufferMock {
  let value = initialValue;
  return {
    getCurrentBuffer: () => value,
    setBuffer: (next: string) => {
      value = next;
    },
  };
}

function makeContext(overrides: Partial<ComboKeyHandlerContext> = {}): ComboKeyHandlerContext {
  const isHandlingActionRef: MutableRefObject<boolean> = { current: false };
  const callbacksRef: MutableRefObject<ComboInsertCallbacks | undefined> = { current: undefined };
  const buf = makeBuffer();
  const base = {
    getCurrentBuffer: buf.getCurrentBuffer,
    setBuffer: buf.setBuffer,
    isHandlingActionRef,
    callbacksRef,
    clearIdBuffer: vi.fn(),
    cancelCombo: vi.fn(),
    flushIdBuffer: vi.fn().mockReturnValue(true),
    removeLastSelectedId: vi.fn(),
    enterAssembleState: vi.fn(),
    returnToComboInput: vi.fn(),
    setInputMode: vi.fn(),
    performInsert: vi.fn().mockResolvedValue(undefined),
    shouldSkipAction: vi.fn().mockReturnValue(false),
  };
  return { ...base, ...overrides } as ComboKeyHandlerContext;
}

function makeEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return { key: "x", preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides } as unknown as KeyboardEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  useInputModeStore.getState().setInputMode("normal");
  useComboStore.getState().resetComboState();
});

describe("shouldHandleActivation", () => {
  it("returns true for activation key in normal state with normal input mode", () => {
    expect(shouldHandleActivation("-", "normal", "normal")).toBe(true);
    expect(shouldHandleActivation("Subtract", "normal", "normal")).toBe(true);
  });

  it("returns false when combo state is not normal", () => {
    expect(shouldHandleActivation("-", "normal", "combo-input")).toBe(false);
    expect(shouldHandleActivation("-", "normal", "assemble")).toBe(false);
  });

  it("returns false when app input mode is not normal", () => {
    expect(shouldHandleActivation("-", "combo", "normal")).toBe(false);
    expect(shouldHandleActivation("-", "locate", "normal")).toBe(false);
  });

  it("returns false for non-activation keys", () => {
    expect(shouldHandleActivation("Enter", "normal", "normal")).toBe(false);
    expect(shouldHandleActivation("1", "normal", "normal")).toBe(false);
  });
});

describe("handleArrowKey", () => {
  it("prevents default and stops dispatch for arrow keys", () => {
    const e = makeEvent();
    expect(handleArrowKey(e, "ArrowUp")).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(mockStopGlobalKeydownDispatch).toHaveBeenCalledWith(e);
  });

  it("returns false for non-arrow keys", () => {
    const e = makeEvent();
    expect(handleArrowKey(e, "Enter")).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
});

describe("handleEscapeKey", () => {
  it("plays cancel sound and triggers cancelCombo", () => {
    const ctx = makeContext();
    const e = makeEvent();
    handleEscapeKey(e, ctx);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(mockPlaySound).toHaveBeenCalledWith(expect.stringContaining("cancel-2.mp3"));
    expect(ctx.cancelCombo).toHaveBeenCalled();
  });
});

describe("handleBackspaceKey", () => {
  it("edits the buffer when it has a value and clears error", () => {
    const buf = makeBuffer("12");
    const ctx = makeContext({ getCurrentBuffer: buf.getCurrentBuffer, setBuffer: buf.setBuffer });
    useComboStore.getState().setError({ key: "previous-error" });
    const e = makeEvent();

    handleBackspaceKey(e, ctx);

    expect(e.preventDefault).toHaveBeenCalled();
    expect(buf.getCurrentBuffer()).toBe("1");
    expect(useComboStore.getState().error).toBeNull();
    expect(ctx.removeLastSelectedId).not.toHaveBeenCalled();
  });

  it("removes the last selected id when buffer is empty", () => {
    useComboStore.setState({
      selectedIds: [asContentId(1), asContentId(2), asContentId(3)],
      comboItems: [],
      comboResult: null,
    });
    const ctx = makeContext();
    const e = makeEvent();

    handleBackspaceKey(e, ctx);

    expect(e.preventDefault).toHaveBeenCalled();
    expect(ctx.removeLastSelectedId).toHaveBeenCalled();
  });

  it("clears stale error and exits early when buffer is empty and no selected ids", () => {
    useComboStore.getState().setError({ key: "stale-error" });
    const ctx = makeContext();
    const e = makeEvent();

    handleBackspaceKey(e, ctx);

    expect(e.preventDefault).toHaveBeenCalled();
    expect(useComboStore.getState().error).toBeNull();
    expect(ctx.removeLastSelectedId).not.toHaveBeenCalled();
  });
});

describe("handleSeparatorKey", () => {
  it("flushes the buffer and resets the handling flag", () => {
    const isHandlingActionRef: MutableRefObject<boolean> = { current: false };
    const ctx = makeContext({ isHandlingActionRef, flushIdBuffer: vi.fn().mockReturnValue(true) });
    const e = makeEvent();

    handleSeparatorKey(e, ctx);

    expect(e.preventDefault).toHaveBeenCalled();
    expect(ctx.flushIdBuffer).toHaveBeenCalled();
    expect(isHandlingActionRef.current).toBe(false);
  });

  it("skips when shouldSkipAction returns true", () => {
    const ctx = makeContext({ shouldSkipAction: vi.fn().mockReturnValue(true) });
    const e = makeEvent();
    handleSeparatorKey(e, ctx);
    expect(ctx.flushIdBuffer).not.toHaveBeenCalled();
  });
});

describe("handlePlusKey", () => {
  it("returns to combo input when in assemble state", () => {
    const ctx = makeContext();
    const e = makeEvent();
    handlePlusKey(e, ctx);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(ctx.returnToComboInput).toHaveBeenCalled();
  });

  it("skips when shouldSkipAction returns true", () => {
    const ctx = makeContext({ shouldSkipAction: vi.fn().mockReturnValue(true) });
    const e = makeEvent();
    handlePlusKey(e, ctx);
    expect(ctx.returnToComboInput).not.toHaveBeenCalled();
  });
});

describe("handleDigitKey", () => {
  it("appends digit to an empty buffer", () => {
    const buf = makeBuffer("");
    const ctx = makeContext({ getCurrentBuffer: buf.getCurrentBuffer, setBuffer: buf.setBuffer });
    const e = makeEvent();
    handleDigitKey(e, "1", ctx);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(buf.getCurrentBuffer()).toBe("1");
  });

  it("replaces the buffer when a previous not-found error exists", () => {
    const buf = makeBuffer("9999");
    const ctx = makeContext({ getCurrentBuffer: buf.getCurrentBuffer, setBuffer: buf.setBuffer });
    useComboStore.getState().setError({ key: "comboIndicator.notFound" });
    const e = makeEvent();
    handleDigitKey(e, "2", ctx);
    expect(buf.getCurrentBuffer()).toBe("2");
    expect(useComboStore.getState().error).toBeNull();
  });

  it("appends to existing buffer when there is no error", () => {
    const buf = makeBuffer("12");
    const ctx = makeContext({ getCurrentBuffer: buf.getCurrentBuffer, setBuffer: buf.setBuffer });
    const e = makeEvent();
    handleDigitKey(e, "3", ctx);
    expect(buf.getCurrentBuffer()).toBe("123");
  });
});

describe("handleEnterKey - combo-input branch", () => {
  it("flushes pending buffer, enters assemble, and runs insert", async () => {
    useComboStore.setState({ selectedIds: [asContentId(1)], comboItems: [], comboResult: null });
    const buf = makeBuffer("1");
    const ctx = makeContext({
      getCurrentBuffer: buf.getCurrentBuffer,
      setBuffer: buf.setBuffer,
      flushIdBuffer: vi.fn().mockReturnValue(true),
    });
    const e = makeEvent({ key: "Enter" });

    handleEnterKey(e, "combo-input", ctx);
    await vi.waitFor(() => expect(ctx.setInputMode).toHaveBeenCalledWith("normal"));

    expect(ctx.enterAssembleState).toHaveBeenCalled();
    expect(ctx.performInsert).toHaveBeenCalled();
  });

  it("shows not-found error when no selections exist", () => {
    useComboStore.setState({ selectedIds: [], comboItems: [], comboResult: null });
    const ctx = makeContext();
    const e = makeEvent({ key: "Enter" });

    handleEnterKey(e, "combo-input", ctx);

    expect(useComboStore.getState().error).toEqual({ key: "comboIndicator.notFound" });
    expect(ctx.enterAssembleState).not.toHaveBeenCalled();
  });

  it("skips when shouldSkipAction returns true", () => {
    const ctx = makeContext({ shouldSkipAction: vi.fn().mockReturnValue(true) });
    handleEnterKey(makeEvent({ key: "Enter" }), "combo-input", ctx);
    expect(ctx.enterAssembleState).not.toHaveBeenCalled();
  });

  it("aborts when flush cannot resolve the current ID", () => {
    useComboStore.setState({ selectedIds: [], comboItems: [], comboResult: null });
    const buf = makeBuffer("99");
    const ctx = makeContext({
      getCurrentBuffer: buf.getCurrentBuffer,
      setBuffer: buf.setBuffer,
      flushIdBuffer: vi.fn().mockReturnValue(false),
    });
    handleEnterKey(makeEvent({ key: "Enter" }), "combo-input", ctx);
    expect(ctx.enterAssembleState).not.toHaveBeenCalled();
    expect(ctx.performInsert).not.toHaveBeenCalled();
  });

  it("triggers onAssemble callback when transitioning to assemble", () => {
    useComboStore.setState({ selectedIds: [asContentId(1)], comboItems: [], comboResult: null });
    const onAssemble = vi.fn();
    const buf = makeBuffer("");
    const ctx = makeContext({
      getCurrentBuffer: buf.getCurrentBuffer,
      setBuffer: buf.setBuffer,
      callbacksRef: { current: { onAssemble } },
    });
    handleEnterKey(makeEvent({ key: "Enter" }), "combo-input", ctx);
    expect(onAssemble).toHaveBeenCalled();
  });
});

describe("handleEnterKey - assemble branch", () => {
  it("re-runs insert and resets input mode when state returns to normal", async () => {
    useComboStore.setState({ selectedIds: [asContentId(1)], comboItems: [], comboResult: null });
    const ctx = makeContext();
    const e = makeEvent({ key: "Enter" });

    // Resolve the post-insert state to "normal" so the .then() resets input mode
    Promise.resolve().then(() => {
      useComboStore.getState().resetComboState();
    });

    handleEnterKey(e, "assemble", ctx);
    await vi.waitFor(() => expect(ctx.setInputMode).toHaveBeenCalledWith("normal"));
    expect(ctx.performInsert).toHaveBeenCalled();
  });

  it("captures insert errors into combo error state", async () => {
    useComboStore.setState({ selectedIds: [asContentId(1)], comboItems: [], comboResult: null });
    const ctx = makeContext({ performInsert: vi.fn().mockRejectedValue(new Error("Insert failed")) });
    handleEnterKey(makeEvent({ key: "Enter" }), "assemble", ctx);
    await vi.waitFor(() => expect(useComboStore.getState().error).toEqual({ key: "Insert failed" }));
  });
});

describe("executeInsertFromTemplate", () => {
  it("returns silently when template resolution returns null", async () => {
    mockResolveTemplateValuesForText.mockResolvedValueOnce(null);
    const ctx = makeContext();
    await executeInsertFromTemplate(ctx, "some text");
    expect(ctx.performInsert).not.toHaveBeenCalled();
  });

  it("uses EMPTY_TEMPLATE_VALUES when text is blank", async () => {
    const ctx = makeContext();
    await executeInsertFromTemplate(ctx, "   ");
    expect(mockResolveTemplateValuesForText).not.toHaveBeenCalled();
    expect(ctx.performInsert).toHaveBeenCalledWith({});
  });

  it("passes resolved template values to performInsert", async () => {
    mockResolveTemplateValuesForText.mockResolvedValueOnce({ name: "Alice" });
    const ctx = makeContext();
    await executeInsertFromTemplate(ctx, "Hello {{name}}");
    expect(ctx.performInsert).toHaveBeenCalledWith({ name: "Alice" });
  });
});

describe("buildComboKeyContext", () => {
  it("returns the deps as-is", () => {
    const buf = makeBuffer();
    const deps = {
      getCurrentBuffer: buf.getCurrentBuffer,
      setBuffer: buf.setBuffer,
      isHandlingActionRef: { current: false } as MutableRefObject<boolean>,
      callbacksRef: { current: undefined } as MutableRefObject<ComboInsertCallbacks | undefined>,
      clearIdBuffer: vi.fn(),
      cancelCombo: vi.fn(),
      flushIdBuffer: vi.fn(),
      removeLastSelectedId: vi.fn(),
      enterAssembleState: vi.fn(),
      returnToComboInput: vi.fn(),
      setInputMode: vi.fn(),
      performInsert: vi.fn(),
      shouldSkipAction: vi.fn(),
    };
    expect(buildComboKeyContext(deps)).toEqual(deps);
  });
});

function act(callback: () => void) {
  callback();
}
