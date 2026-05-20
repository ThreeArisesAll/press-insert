import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import type { Content } from "../types";
import { useAppStore } from "../store/useAppStore";
import { useComboStore, type ComboItem } from "../store/useComboStore";
import { useModalStore } from "../store/useModalStore";
import { joinComboTextParts } from "../utils/comboInsertText";
import { buildContentRapidIdIndex, findContentByRapidIdIndexed } from "../utils/contentRapidId";
import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys";
import { createRapidIdBufferController } from "../utils/rapidIdBuffer";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { EMPTY_TEMPLATE_VALUES, resolveTemplateValuesForText } from "../utils/templateInsert";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./useGlobalKeydown";
import { isComboActivationKey, isComboSeparatorKey, isPlusKey, MAX_ID_DIGITS } from "../utils/comboInsertKeys";
import { getMediaPlaceholder, isMediaContent } from "../utils/contentType";
import { playSound } from "../utils/sound";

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

export interface ComboInsertCallbacks {
  onActivated?: () => void;
  onCancelled?: () => void;
  onAssemble?: () => void;
}

export function useComboInsert(callbacks?: ComboInsertCallbacks) {
  const contents = useAppStore((state) => state.contents);
  const selectedLibraryId = useAppStore((state) => state.selectedLibraryId);
  const setInputMode = useAppStore((state) => state.setInputMode);
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);

  const contentIndex = useMemo(() => {
    return buildContentRapidIdIndex(contents);
  }, [contents]);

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
    return createRapidIdBufferController(
      { getValue: getCurrentIdBuffer, setValue: setCurrentIdBufferValue },
      MAX_ID_DIGITS,
    );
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
      addSelectedId(targetId, content);
      return true;
    } else {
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

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (useModalStore.getState().isAnyModalOpen()) {
        return;
      }

      if (shouldIgnoreKeyboardTarget(e.target)) {
        return;
      }

      const key = e.key;
      const latestAppInputMode = useAppStore.getState().inputMode;
      const latestComboState = useComboStore.getState().comboState;

      if (isComboActivationKey(key) && latestComboState === "normal") {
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

      if (latestComboState === "normal") {
        return;
      }

      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) {
        e.preventDefault();
        stopGlobalKeydownDispatch(e);
        return;
      }

      if (key === "Escape") {
        e.preventDefault();
        playSound(new URL("../sounds/cancel-2.mp3", import.meta.url).href);
        cancelCombo();
        return;
      }

      if (key === "Backspace") {
        e.preventDefault();
        if (idBuffer.hasValue()) {
          idBuffer.backspace();
          useComboStore.getState().setError(null);
        } else {
          const comboStore = useComboStore.getState();

          if (comboStore.selectedIds.length === 0) {
            if (comboStore.error) {
              comboStore.setError(null);
            }
            return;
          }

          removeLastSelectedId();
        }
        return;
      }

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

          enterAssembleState();
          callbacksRef.current?.onAssemble?.();

          const executeInsert = async () => {
            const latestState = useComboStore.getState();
            const templateSourceText = latestState.comboResult?.templateText ?? "";
            const templateValues =
              templateSourceText.trim().length > 0 ?
                await resolveTemplateValuesForText(templateSourceText)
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
              templateSourceText.trim().length > 0 ?
                await resolveTemplateValuesForText(templateSourceText)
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

      if (isComboSeparatorKey(key) && latestComboState === "combo-input") {
        if (shouldSkipAction(e)) {
          return;
        }

        e.preventDefault();
        isHandlingActionRef.current = true;
        try {
          flushIdBuffer();
        } finally {
          isHandlingActionRef.current = false;
        }
        return;
      }

      if (isPlusKey(key) && latestComboState === "assemble") {
        if (shouldSkipAction(e)) {
          return;
        }

        e.preventDefault();
        returnToComboInput();
        return;
      }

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
    ],
  );

  useGlobalKeydown(handleKeyDown, { priority: 70 });

  useEffect(() => {
    if (comboState === "normal") {
      clearIdBuffer();
      isHandlingActionRef.current = false;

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
