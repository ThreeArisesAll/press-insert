/**
 * Combo Insert Hook
 * Handles keyboard input and state management in combo insert mode
 *
 * Features:
 * - Press `-` key (main or numpad) to activate combo insert mode
 * - Multi-digit ID accumulation buffer (e.g., type "57" then "+")
 * - Display with + connection (e.g., "1 + 57 + 152 + 309")
 * - Backspace to delete last buffer digit, or remove last selection if buffer empty
 * - Enter to directly insert combined content (no preview step)
 *
 * Number keys in combo insert mode resolve global Display IDs across libraries.
 */

import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import type { Content } from "../types";
import { useAppStore } from "../store/useAppStore";
import { useComboStore, type ComboItem } from "../store/useComboStore";
import { useModalStore } from "../store/useModalStore";
import { joinComboTextParts } from "../utils/comboInsertText";
import {
  buildContentDisplayIdIndex,
  findContentByDisplayIdIndexed,
} from "../utils/contentDisplayId";
import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys";
import { createDisplayIdBufferController } from "../utils/displayIdBuffer";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { EMPTY_TEMPLATE_VALUES, resolveTemplateValuesForText } from "../utils/templateInsert";
import { useGlobalKeydown } from "./useGlobalKeydown";
import {
  isComboActivationKey,
  isComboSeparatorKey,
  isPlusKey,
  MAX_ID_DIGITS,
} from "../utils/comboInsertKeys";
import { getMediaPlaceholder, isMediaContent } from "../utils/contentType";

function createComboPreviewItem(id: number, content: Content): ComboItem {
  return {
    id,
    content,
    isImage: isMediaContent(content),
    preview:
      content.content_type === "text"
        ? content.text_value || ""
        : getMediaPlaceholder(content.content_type),
  };
}

function buildPreviewTextFromItems(comboItems: ComboItem[], autoAppendSpace: boolean): string {
  const previewFromItemsParts: string[] = [];
  const pendingTextParts: string[] = [];

  const flushTextParts = () => {
    if (pendingTextParts.length === 0) {
      return;
    }

    previewFromItemsParts.push(joinComboTextParts(pendingTextParts, { autoAppendSpace }));
    pendingTextParts.length = 0;
  };

  comboItems.forEach((item) => {
    if (item.isImage) {
      flushTextParts();
      previewFromItemsParts.push(getMediaPlaceholder(item.content?.content_type));
      return;
    }

    if (item.preview) {
      pendingTextParts.push(item.preview);
    }
  });

  flushTextParts();
  return previewFromItemsParts.join("");
}

// ============================================================================
// Type Definitions
// ============================================================================

export interface ComboInsertCallbacks {
  /** Combo insert mode activated callback */
  onActivated?: () => void;
  /** Combo insert mode cancelled callback */
  onCancelled?: () => void;
  /** Assemble state entered callback */
  onAssemble?: () => void;
}

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Combo Insert Hook
 */
export function useComboInsert(callbacks?: ComboInsertCallbacks) {
  // Get contents and selected library from app store
  const contents = useAppStore((state) => state.contents);
  const selectedLibraryId = useAppStore((state) => state.selectedLibraryId);
  const setInputMode = useAppStore((state) => state.setInputMode);
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);

  const contentIndex = useMemo(() => {
    return buildContentDisplayIdIndex(contents);
  }, [contents]);

  // Get combo store actions and state
  const comboState = useComboStore((state) => state.comboState);
  const selectedIds = useComboStore((state) => state.selectedIds);
  const comboItems = useComboStore((state) => state.comboItems);
  const comboResult = useComboStore((state) => state.comboResult);
  const isInserting = useComboStore((state) => state.isInserting);
  const comboError = useComboStore((state) => state.error);

  const activateComboMode = useComboStore((state) => state.activateComboMode);
  const exitComboMode = useComboStore((state) => state.exitComboMode);
  const enterAssembleState = useComboStore((state) => state.enterAssembleState);
  const returnToNormal = useComboStore((state) => state.returnToNormal);
  const returnToComboInput = useComboStore((state) => state.returnToComboInput);

  const addSelectedId = useComboStore((state) => state.addSelectedId);
  const removeLastSelectedId = useComboStore((state) => state.removeLastSelectedId);
  const performInsert = useComboStore((state) => state.performInsert);

  // Multi-digit ID accumulation buffer
  const [currentIdBuffer, setCurrentIdBuffer] = useState("");
  const currentIdBufferRef = useRef("");
  const isHandlingActionRef = useRef(false);
  const lastLibraryIdRef = useRef<number | null>(selectedLibraryId);
  const getCurrentIdBuffer = useCallback((): string => {
    return currentIdBufferRef.current;
  }, []);
  const setCurrentIdBufferValue = useCallback((nextBuffer: string): void => {
    currentIdBufferRef.current = nextBuffer;
    setCurrentIdBuffer(nextBuffer);
  }, []);
  const idBuffer = useMemo(() => {
    return createDisplayIdBufferController(
      {
        getValue: getCurrentIdBuffer,
        setValue: setCurrentIdBufferValue,
      },
      MAX_ID_DIGITS
    );
  }, [getCurrentIdBuffer, setCurrentIdBufferValue]);

  // Callback refs
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  // ============================================================================
  // Internal Helpers
  // ============================================================================

  /** Clear the ID buffer (both ref and state) */
  const clearIdBuffer = useCallback(() => {
    idBuffer.clear();
  }, [idBuffer]);

  /**
   * Check if keyboard action should be skipped due to ongoing action/insert
   */
  const shouldSkipAction = useCallback((e: KeyboardEvent): boolean => {
    if (isHandlingActionRef.current || useComboStore.getState().isInserting) {
      e.preventDefault();
      return true;
    }
    return false;
  }, []);

  /**
   * Flush the current ID buffer: resolve to display ID, add to selection, clear buffer.
   * Returns true if content was found and added, false otherwise.
   */
  const flushIdBuffer = useCallback(() => {
    const buffer = idBuffer.getValue();
    if (!buffer) return false;

    const targetId = idBuffer.parseDisplayId();
    if (targetId === null) {
      return false;
    }

    // Find content by global user-visible ID.
    const content = findContentByDisplayIdIndexed(contentIndex, contents, targetId);

    if (content) {
      clearIdBuffer();
      addSelectedId(targetId, content);
      return true;
    } else {
      // Show error for invalid display ID
      const { setError } = useComboStore.getState();
      setError(`Content not found`);
      return false;
    }
  }, [idBuffer, contentIndex, contents, addSelectedId, clearIdBuffer]);

  const cancelCombo = useCallback(() => {
    clearIdBuffer();
    exitComboMode();
    setInputMode("normal");
    callbacksRef.current?.onCancelled?.();
  }, [clearIdBuffer, exitComboMode, setInputMode]);

  /**
   * Handle keyboard event
   */
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      // Don't handle if any modal is open - prevents interference with modal interactions
      if (useModalStore.getState().isAnyModalOpen()) {
        return;
      }

      // Don't handle if in input box or editable element
      if (shouldIgnoreKeyboardTarget(e.target)) {
        return;
      }

      const key = e.key;
      const latestAppInputMode = useAppStore.getState().inputMode;
      const latestComboState = useComboStore.getState().comboState;

      // Handle combo insert mode activation
      if (isComboActivationKey(key) && latestComboState === "normal") {
        // Combo insert must only be entered from the latest normal state so it
        // cannot preempt an active quick-insert session.
        if (latestAppInputMode !== "normal") {
          return;
        }

        e.preventDefault();
        clearIdBuffer();
        activateComboMode();
        setInputMode("combo");
        callbacksRef.current?.onActivated?.();
        return;
      }

      // If not in combo insert mode, don't handle other keys
      if (latestComboState === "normal") {
        return;
      }

      // Handle Escape to cancel
      if (key === "Escape") {
        e.preventDefault();
        cancelCombo();
        return;
      }

      // Handle Backspace
      if (key === "Backspace") {
        e.preventDefault();
        if (idBuffer.hasValue()) {
          idBuffer.backspace();
          useComboStore.getState().setError(null);
        } else {
          const comboStore = useComboStore.getState();

          // In an empty error state there is nothing to delete, so keep combo
          // mode active and just dismiss the error.
          if (comboStore.selectedIds.length === 0) {
            if (comboStore.error) {
              comboStore.setError(null);
            }
            return;
          }

          // Buffer empty: remove last selected ID
          removeLastSelectedId();
        }
        return;
      }

      // Handle Enter
      if (key === "Enter") {
        if (shouldSkipAction(e)) {
          return;
        }

        e.preventDefault();

        if (latestComboState === "combo-input") {
          isHandlingActionRef.current = true;

          const hadPendingBuffer = idBuffer.hasValue();
          const didFlushCurrentBuffer = hadPendingBuffer ? flushIdBuffer() : false;
          const latestSelectedIds = useComboStore.getState().selectedIds;

          // Keep combo input interactive when the current Display ID is invalid.
          if (hadPendingBuffer && !didFlushCurrentBuffer) {
            isHandlingActionRef.current = false;
            return;
          }

          if (latestSelectedIds.length === 0) {
            const { setError } = useComboStore.getState();
            setError("Content not found");
            isHandlingActionRef.current = false;
            return;
          }

          // Build combo result (enter assemble state internally)
          enterAssembleState();
          callbacksRef.current?.onAssemble?.();

          const executeInsert = async () => {
            // Resolve template values before insert
            const latestState = useComboStore.getState();
            const templateSourceText = latestState.comboResult?.templateText ?? "";
            const templateValues =
              templateSourceText.trim().length > 0
                ? await resolveTemplateValuesForText(templateSourceText)
                : EMPTY_TEMPLATE_VALUES;
            if (templateValues === null) {
              return;
            }

            await performInsert(templateValues);
          };

          executeInsert()
            .then(() => {
              setInputMode("normal");
            })
            .catch((err) => {
              const { setError } = useComboStore.getState();
              setError(err.message || "Insert operation failed");
            })
            .finally(() => {
              isHandlingActionRef.current = false;
            });
        } else if (latestComboState === "assemble") {
          isHandlingActionRef.current = true;
          const executeInsert = async () => {
            const latestState = useComboStore.getState();
            const templateSourceText = latestState.comboResult?.templateText ?? "";
            const templateValues =
              templateSourceText.trim().length > 0
                ? await resolveTemplateValuesForText(templateSourceText)
                : EMPTY_TEMPLATE_VALUES;
            if (templateValues === null) {
              return;
            }

            await performInsert(templateValues);
          };

          executeInsert()
            .then(() => {
              const latestState = useComboStore.getState();
              if (latestState.comboState === "normal") {
                setInputMode("normal");
              }
            })
            .catch((err) => {
              const { setError } = useComboStore.getState();
              setError(err.message || "Insert operation failed");
            })
            .finally(() => {
              isHandlingActionRef.current = false;
            });
        }
        return;
      }

      // Handle plus key (+) as separator in combo-input mode to confirm current ID
      if (isComboSeparatorKey(key) && latestComboState === "combo-input") {
        if (shouldSkipAction(e)) {
          return;
        }

        e.preventDefault();
        isHandlingActionRef.current = true;
        try {
          // Flush current buffer to finalize the current ID
          flushIdBuffer();
        } finally {
          isHandlingActionRef.current = false;
        }
        return;
      }

      // Handle plus key (+) in assemble mode to continue adding items
      if (isPlusKey(key) && latestComboState === "assemble") {
        if (shouldSkipAction(e)) {
          return;
        }

        e.preventDefault();
        // Return to combo-input mode to allow adding more items
        returnToComboInput();
        return;
      }

      // Handle digit key input - accumulate into buffer
      if (isDigitKey(key) && latestComboState === "combo-input") {
        e.preventDefault();
        e.stopPropagation();

        const digit = DIGIT_KEY_MAP[key];
        const comboStore = useComboStore.getState();
        const shouldReplaceInvalidBuffer = comboStore.error !== null && idBuffer.hasValue();
        const newBuffer = idBuffer.appendDigit(digit, { replace: shouldReplaceInvalidBuffer });
        if (newBuffer !== null) {
          comboStore.setError(null);
        }
      }
    },
    [
      setInputMode,
      activateComboMode,
      enterAssembleState,
      returnToComboInput,
      removeLastSelectedId,
      performInsert,
      flushIdBuffer,
      idBuffer,
      cancelCombo,
      clearIdBuffer,
      shouldSkipAction,
    ]
  );

  useGlobalKeydown(handleKeyDown, { priority: 70 });

  // Reset buffer when exiting combo insert mode
  useEffect(() => {
    if (comboState === "normal") {
      clearIdBuffer();
      isHandlingActionRef.current = false;

      // Keep the app-level input mode in sync with the combo state machine.
      if (useAppStore.getState().inputMode === "combo") {
        setInputMode("normal");
      }
    }
  }, [clearIdBuffer, comboState, setInputMode]);

  useEffect(() => {
    if (lastLibraryIdRef.current === selectedLibraryId) {
      return;
    }

    lastLibraryIdRef.current = selectedLibraryId;
    isHandlingActionRef.current = false;
    clearIdBuffer();

    if (comboState !== "normal") {
      returnToNormal();
      setInputMode("normal");
      callbacksRef.current?.onCancelled?.();
    }
  }, [selectedLibraryId, comboState, returnToNormal, setInputMode, clearIdBuffer]);

  const pendingPreviewItem = useMemo(() => {
    if (comboState !== "combo-input" || !currentIdBuffer) {
      return null;
    }

    const targetId = idBuffer.parseDisplayId();
    if (targetId === null) {
      return null;
    }

    const content = findContentByDisplayIdIndexed(contentIndex, contents, targetId);
    if (!content) {
      return null;
    }

    return createComboPreviewItem(targetId, content);
  }, [idBuffer, comboState, currentIdBuffer, contentIndex, contents]);

  const previewItems = useMemo(() => {
    if (comboState !== "combo-input" || !pendingPreviewItem) {
      return comboItems;
    }

    return [...comboItems, pendingPreviewItem];
  }, [comboItems, comboState, pendingPreviewItem]);

  const previewText = useMemo(() => {
    const previewFromItems = buildPreviewTextFromItems(previewItems, autoAppendComboSpace);

    // In combo input mode, preview should reflect confirmed items and the
    // currently typed display ID as soon as it resolves to a valid content item.
    if (comboState === "combo-input") {
      return previewFromItems;
    }

    if (comboResult?.text) {
      return comboResult.text;
    }

    return previewFromItems;
  }, [comboState, previewItems, comboResult, autoAppendComboSpace]);

  const imageCount = useMemo(
    () => previewItems.filter((item) => item.isImage).length,
    [previewItems]
  );

  return {
    // State for ComboIndicator component
    comboState,
    selectedIds,
    previewText,
    error: comboError,
    isInserting,
    imageCount,
    currentIdBuffer,
    cancel: cancelCombo,
  };
}
