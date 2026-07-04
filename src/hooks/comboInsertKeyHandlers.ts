/**
 * Combo Insert Key Sub-Handlers
 *
 * Extracted from useComboInsert.handleKeyDown to reduce its cyclomatic
 * complexity. Each sub-handler takes a `ComboKeyHandlerContext` and the
 * originating KeyboardEvent so the dispatcher in useComboInsert stays a
 * thin switch over key identifiers.
 *
 * All side effects are explicit through the context (no hidden closure
 * references), which keeps these functions unit-testable in isolation.
 */

import type { MutableRefObject } from "react";
import type { TemplateValues } from "../utils/templateInsert";
import { EMPTY_TEMPLATE_VALUES, resolveTemplateValuesForText } from "../utils/templateInsert";
import type { ComboState, ComboItem } from "../store/useComboStore";
import { useComboStore } from "../store/useComboStore";
import { stopGlobalKeydownDispatch } from "./useGlobalKeydown";
import { playSound } from "../utils/sound";
import { isComboActivationKey } from "../utils/comboInsertKeys";
// ponytail: digitKeys removed — inline regex used instead

/** Stable callback container passed to useComboInsert callers. */
export interface ComboInsertCallbacks {
  onActivated?: () => void;
  onCancelled?: () => void;
  onAssemble?: () => void;
}

/** App-level input mode mirrored from useAppStore. */
export type AppInputMode = "normal" | "combo" | "locate";

/**
 * Shared state and action surface required by every sub-handler. The hook
 * builds a fresh object on every render (cheap — all values are stable
 * refs or store-bound callbacks) so sub-handlers can be tested against
 * a plain object without React.
 */
export interface ComboKeyHandlerContext {
  getCurrentBuffer: () => string;
  setBuffer: (v: string) => void;
  isHandlingActionRef: MutableRefObject<boolean>;
  callbacksRef: MutableRefObject<ComboInsertCallbacks | undefined>;
  clearIdBuffer: () => void;
  cancelCombo: () => void;
  flushIdBuffer: () => boolean;
  removeLastSelectedId: () => void;
  enterAssembleState: () => void;
  returnToComboInput: () => void;
  setInputMode: (mode: AppInputMode) => void;
  performInsert: (templateValues: TemplateValues) => Promise<unknown>;
  shouldSkipAction: (e: KeyboardEvent) => boolean;
}

const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

/**
 * Pure predicate: should the activation key (e.g. `-` / `Subtract`) start
 * combo mode right now? Extracted so the dispatcher and tests share one
 * source of truth for the entry conditions.
 */
export function shouldHandleActivation(
  key: string,
  latestAppInputMode: AppInputMode,
  latestComboState: ComboState,
): boolean {
  return isComboActivationKey(key) && latestComboState === "normal" && latestAppInputMode === "normal";
}

/** Arrow key guard. Returns true if the key was an arrow (event handled). */
export function handleArrowKey(e: KeyboardEvent, key: string): boolean {
  if (!ARROW_KEYS.includes(key)) return false;
  e.preventDefault();
  stopGlobalKeydownDispatch(e);
  return true;
}

/** Escape: cancel combo and play the dedicated cancel sound. */
export function handleEscapeKey(e: KeyboardEvent, ctx: ComboKeyHandlerContext): void {
  e.preventDefault();
  playSound("/sounds/cancel-2.mp3");
  ctx.cancelCombo();
}

/**
 * Backspace: edit the active Rapid ID buffer; if empty, remove the last
 * confirmed selection. Clears the error indicator in both branches so
 * stale "not found" messages disappear as the user corrects input.
 */
export function handleBackspaceKey(e: KeyboardEvent, ctx: ComboKeyHandlerContext): void {
  e.preventDefault();
  if (ctx.getCurrentBuffer().length > 0) {
    const buf = ctx.getCurrentBuffer();
    ctx.setBuffer(buf.slice(0, -1));
    const comboStore = useComboStore.getState();
    comboStore.setError(null);
    if (comboStore.advisoryError) {
      comboStore.setAdvisoryError(null);
    }
    return;
  }

  const comboStore = useComboStore.getState();
  if (comboStore.selectedIds.length === 0) {
    if (comboStore.error) {
      comboStore.setError(null);
    }
    if (comboStore.advisoryError) {
      comboStore.setAdvisoryError(null);
    }
    return;
  }

  ctx.removeLastSelectedId();
}

/**
 * Resolve template values (if any) and call performInsert. Returns
 * silently when the user cancels template variable input.
 */
export async function executeInsertFromTemplate(ctx: ComboKeyHandlerContext, sourceText: string): Promise<void> {
  const templateValues =
    sourceText.trim().length > 0 ? await resolveTemplateValuesForText(sourceText) : EMPTY_TEMPLATE_VALUES;
  if (templateValues === null) {
    return;
  }
  await ctx.performInsert(templateValues);
}

/**
 * Enter: from combo-input, flush the buffer and run the insert sequence;
 * from assemble, re-run the insert sequence (used for retry after a
 * failed insert).
 */
export function handleEnterKey(e: KeyboardEvent, latestComboState: ComboState, ctx: ComboKeyHandlerContext): void {
  if (ctx.shouldSkipAction(e)) {
    return;
  }
  e.preventDefault();

  if (latestComboState === "combo-input") {
    ctx.isHandlingActionRef.current = true;

    const hadPendingBuffer = ctx.getCurrentBuffer().length > 0;
    const didFlushCurrentBuffer = hadPendingBuffer ? ctx.flushIdBuffer() : false;
    const latestSelectedIds = useComboStore.getState().selectedIds;

    if (hadPendingBuffer && !didFlushCurrentBuffer) {
      ctx.isHandlingActionRef.current = false;
      return;
    }

    if (latestSelectedIds.length === 0) {
      const { setError } = useComboStore.getState();
      setError({ key: "comboIndicator.notFound" });
      ctx.isHandlingActionRef.current = false;
      return;
    }

    ctx.enterAssembleState();
    ctx.callbacksRef.current?.onAssemble?.();

    const sourceText = useComboStore.getState().comboResult?.templateText ?? "";
    executeInsertFromTemplate(ctx, sourceText)
      .then(() => {
        ctx.setInputMode("normal");
      })
      .catch((err) => {
        const { setError } = useComboStore.getState();
        setError({ key: err.message || "Insert operation failed" });
      })
      .finally(() => {
        ctx.isHandlingActionRef.current = false;
      });
    return;
  }

  if (latestComboState === "assemble") {
    ctx.isHandlingActionRef.current = true;
    const sourceText = useComboStore.getState().comboResult?.templateText ?? "";
    executeInsertFromTemplate(ctx, sourceText)
      .then(() => {
        const latestState = useComboStore.getState();
        if (latestState.comboState === "normal") {
          ctx.setInputMode("normal");
        }
      })
      .catch((err) => {
        const { setError } = useComboStore.getState();
        setError({ key: err.message || "Insert operation failed" });
      })
      .finally(() => {
        ctx.isHandlingActionRef.current = false;
      });
  }
}

/** Separator key (e.g. `+`): commit the current Rapid ID buffer. */
export function handleSeparatorKey(e: KeyboardEvent, ctx: ComboKeyHandlerContext): void {
  if (ctx.shouldSkipAction(e)) {
    return;
  }
  e.preventDefault();
  ctx.isHandlingActionRef.current = true;
  try {
    ctx.flushIdBuffer();
  } finally {
    ctx.isHandlingActionRef.current = false;
  }
}

/** Plus key in assemble state: re-enter combo-input to add more items. */
export function handlePlusKey(e: KeyboardEvent, ctx: ComboKeyHandlerContext): void {
  if (ctx.shouldSkipAction(e)) {
    return;
  }
  e.preventDefault();
  ctx.returnToComboInput();
}

/**
 * Digit key in combo-input: append the mapped digit to the Rapid ID
 * buffer. If a previous "not found" error is showing, the new digit
 * replaces the buffer (clears the user's stale attempt).
 */
export function handleDigitKey(e: KeyboardEvent, key: string, ctx: ComboKeyHandlerContext): void {
  e.preventDefault();
  e.stopPropagation();

  const digit = key;
  const comboStore = useComboStore.getState();
  const hasBuffer = ctx.getCurrentBuffer().length > 0;
  const shouldReplaceInvalidBuffer = comboStore.error !== null && hasBuffer;
  const buf = ctx.getCurrentBuffer();
  const newBuf = shouldReplaceInvalidBuffer ? digit : buf + digit;
  if (newBuf.length <= 16) {
    ctx.setBuffer(newBuf);
  }
  comboStore.setError(null);
  if (comboStore.advisoryError) {
    comboStore.setAdvisoryError(null);
  }
}

/**
 * Build a context object from the dependencies needed by the
 * sub-handlers. Hoisted to keep useComboInsert's dispatcher readable.
 */
export function buildComboKeyContext(deps: {
  getCurrentBuffer: () => string;
  setBuffer: (v: string) => void;
  isHandlingActionRef: MutableRefObject<boolean>;
  callbacksRef: MutableRefObject<ComboInsertCallbacks | undefined>;
  clearIdBuffer: () => void;
  cancelCombo: () => void;
  flushIdBuffer: () => boolean;
  removeLastSelectedId: () => void;
  enterAssembleState: () => void;
  returnToComboInput: () => void;
  setInputMode: (mode: AppInputMode) => void;
  performInsert: (templateValues: TemplateValues) => Promise<unknown>;
  shouldSkipAction: (e: KeyboardEvent) => boolean;
}): ComboKeyHandlerContext {
  return deps;
}

// Re-export for callers that import ComboItem alongside callbacks.
export type { ComboItem };
