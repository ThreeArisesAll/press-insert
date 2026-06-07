import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import type { Content } from "../types";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useComboStore, type ComboItem } from "../store/useComboStore";
import { useModalStore } from "../store/useModalStore";
import { joinComboTextParts } from "../utils/comboInsertText";
import { buildContentRapidIdIndex, findContentByRapidIdIndexed } from "../utils/contentRapidId";
import { isDigitKey } from "../utils/digitKeys";
import { createRapidIdBufferController } from "../utils/rapidIdBuffer";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import type { TemplateValues } from "../utils/templateInsert";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { isComboSeparatorKey, isPlusKey } from "../utils/comboInsertKeys";
import { getMediaPlaceholder, isMediaContent } from "../utils/contentType";
import {
  buildComboKeyContext,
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
} from "./comboInsertKeyHandlers";

export type { ComboInsertCallbacks } from "./comboInsertKeyHandlers";

function createComboPreviewItem(id: number, content: Content): ComboItem {
  return {
    id,
    content,
    isImage: isMediaContent(content),
    preview: content.content_type === "text" ? content.text_value || "" : getMediaPlaceholder(content.content_type),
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
// Hook Implementation
// ============================================================================

/**
 * Hook for combo insert mode — a state machine that lets users compose
 * multi-item insert sequences by typing Rapid IDs separated by `+` or `Enter`.
 *
 * State machine transitions:
 *   normal → combo-input  : user presses the combo activation key (`=`)
 *   combo-input → assemble: user presses `Enter` (flushes pending ID buffer)
 *   assemble → insert     : user presses `Enter` again (executes the sequence)
 *   any → normal          : `Escape`, library change, or insert completion
 *
 * In `combo-input` state, digit keys build a Rapid ID buffer; `+` or `Enter`
 * commits the current ID and starts the next one. In `assemble` state, `+`
 * returns to `combo-input` to add more items.
 *
 * @param callbacks - Optional lifecycle callbacks for activation, cancellation, etc.
 * @returns Current combo state, selected IDs, preview text, and cancel function.
 */
export function useComboInsert(callbacks?: ComboInsertCallbacks) {
  const contents = useContentDataStore((state) => state.contents);
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const setInputMode = useInputModeStore((state) => state.setInputMode);
  const autoAppendComboSpace = useUiPreferencesStore((state) => state.autoAppendComboSpace);

  const contentIndex = useMemo(() => {
    return buildContentRapidIdIndex(contents);
  }, [contents]);

  const comboState = useComboStore((state) => state.comboState);
  const comboError = useComboStore((state) => state.error);

  const activateComboMode = useComboStore((state) => state.activateComboMode);
  const exitComboMode = useComboStore((state) => state.exitComboMode);
  const enterAssembleState = useComboStore((state) => state.enterAssembleState);
  const returnToNormal = useComboStore((state) => state.returnToNormal);
  const returnToComboInput = useComboStore((state) => state.returnToComboInput);

  const removeLastSelectedId = useComboStore((state) => state.removeLastSelectedId);
  const performInsert = useComboStore((state) => state.performInsert);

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
    return createRapidIdBufferController({ getValue: getCurrentIdBuffer, setValue: setCurrentIdBufferValue });
  }, [getCurrentIdBuffer, setCurrentIdBufferValue]);

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  // ============================================================================
  // Internal Helpers
  // ============================================================================

  const clearIdBuffer = useCallback(() => {
    idBuffer.clear();
  }, [idBuffer]);

  const shouldSkipAction = useCallback((e: KeyboardEvent): boolean => {
    if (isHandlingActionRef.current || useComboStore.getState().isInserting) {
      e.preventDefault();
      return true;
    }
    return false;
  }, []);

  const flushIdBuffer = useCallback(() => {
    const buffer = idBuffer.getValue();
    if (!buffer) return false;

    const targetId = idBuffer.parseRapidId();
    if (targetId === null) {
      return false;
    }

    const content = findContentByRapidIdIndexed(contentIndex, contents, targetId);

    if (content) {
      clearIdBuffer();
      useComboStore.getState().addSelectedId(targetId, content);
      return true;
    } else {
      const { setError } = useComboStore.getState();
      setError("comboIndicator.notFound");
      return false;
    }
  }, [idBuffer, contentIndex, contents, clearIdBuffer]);

  const cancelCombo = useCallback(() => {
    clearIdBuffer();
    exitComboMode();
    setInputMode("normal");
    callbacksRef.current?.onCancelled?.();
  }, [clearIdBuffer, exitComboMode, setInputMode]);

  const performInsertWithTemplateValues = useCallback(
    async (templateValues: TemplateValues) => {
      return performInsert(templateValues);
    },
    [performInsert],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (useModalStore.getState().isAnyModalOpen()) {
        return;
      }

      if (shouldIgnoreKeyboardTarget(e.target)) {
        return;
      }

      const key = e.key;
      const latestAppInputMode = useInputModeStore.getState().inputMode as AppInputMode;
      const latestComboState = useComboStore.getState().comboState;

      if (shouldHandleActivation(key, latestAppInputMode, latestComboState)) {
        e.preventDefault();
        clearIdBuffer();
        activateComboMode();
        setInputMode("combo");
        callbacksRef.current?.onActivated?.();
        return;
      }

      if (latestComboState === "normal") {
        return;
      }

      const ctx = buildComboKeyContext({
        idBuffer,
        isHandlingActionRef,
        callbacksRef,
        clearIdBuffer,
        cancelCombo,
        flushIdBuffer,
        removeLastSelectedId,
        enterAssembleState,
        returnToComboInput,
        setInputMode,
        performInsert: performInsertWithTemplateValues,
        shouldSkipAction,
      });

      if (handleArrowKey(e, key)) return;
      if (key === "Escape") return handleEscapeKey(e, ctx);
      if (key === "Backspace") return handleBackspaceKey(e, ctx);
      if (key === "Enter") return handleEnterKey(e, latestComboState, ctx);
      if (isComboSeparatorKey(key) && latestComboState === "combo-input") return handleSeparatorKey(e, ctx);
      if (isPlusKey(key) && latestComboState === "assemble") return handlePlusKey(e, ctx);
      if (isDigitKey(key) && latestComboState === "combo-input") return handleDigitKey(e, key, ctx);
    },
    [
      setInputMode,
      activateComboMode,
      enterAssembleState,
      returnToComboInput,
      removeLastSelectedId,
      performInsertWithTemplateValues,
      flushIdBuffer,
      idBuffer,
      cancelCombo,
      clearIdBuffer,
      shouldSkipAction,
    ],
  );

  useGlobalKeydown(handleKeyDown, { priority: 70 });

  useEffect(() => {
    if (comboState === "normal") {
      clearIdBuffer();
      isHandlingActionRef.current = false;

      if (useInputModeStore.getState().inputMode === "combo") {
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

  const selectedIds = useComboStore((state) => state.selectedIds);
  const comboItems = useComboStore((state) => state.comboItems);
  const comboResult = useComboStore((state) => state.comboResult);
  const isInserting = useComboStore((state) => state.isInserting);

  const pendingPreviewItem = useMemo(() => {
    if (comboState !== "combo-input" || !currentIdBuffer) {
      return null;
    }

    const targetId = idBuffer.parseRapidId();
    if (targetId === null) {
      return null;
    }

    const content = findContentByRapidIdIndexed(contentIndex, contents, targetId);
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

    if (comboState === "combo-input") {
      return previewFromItems;
    }

    if (comboResult?.text) {
      return comboResult.text;
    }

    return previewFromItems;
  }, [comboState, previewItems, comboResult, autoAppendComboSpace]);

  const imageCount = useMemo(() => previewItems.filter((item) => item.isImage).length, [previewItems]);

  return {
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
