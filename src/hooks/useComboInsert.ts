import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import type { Content } from "../types";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useInputModeStore } from "../store/useInputModeStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import { useComboStore, type ComboError, type ComboItem, type ComboResult } from "../store/useComboStore";
import { joinComboTextParts } from "../utils/comboInsertText";
import { buildContentRapidIdIndex, findContentByRapidIdIndexed } from "../utils/contentRapidId";
import { isDigitKey } from "../utils/digitKeys";
import { createRapidIdBufferController } from "../utils/rapidIdBuffer";
import { EMPTY_TEMPLATE_VALUES, type TemplateValues } from "../utils/templateInsert";
import { useGlobalKeydown } from "./useGlobalKeydown";
import { isComboSeparatorKey, isPlusKey } from "../utils/comboInsertKeys";
import { CONTENT_TYPE } from "../constants/contentType";
import { getContentPlaceholder } from "../utils/contentType";
import { buildOrderedContentInsertPayload, executeOrderedInsertPayload } from "../utils/insertExecution";
import { playSound } from "../utils/sound";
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
import { useContentRapidIdIndex } from "./useContentRapidIdIndex";
import { useKeyboardInputGuard } from "./useKeyboardInputGuard";
import { useLibraryChangeReset } from "./useLibraryChangeReset";
import { RAPID_ID_NOT_FOUND_DEBOUNCE_MS } from "./useQuickInsert";

export type { ComboInsertCallbacks } from "./comboInsertKeyHandlers";

function createComboPreviewItem(id: number, content: Content): ComboItem {
  return {
    id,
    content,
    isFile: content.content_type === CONTENT_TYPE.FILE,
    preview:
      content.content_type === CONTENT_TYPE.TEXT ? content.text_value || ""
      : content.content_type === CONTENT_TYPE.URL ? content.url_value || ""
      : getContentPlaceholder(content.content_type),
  };
}

function buildComboResultFromItems(comboItems: ComboItem[]): ComboResult {
  const { contents } = useContentDataStore.getState();
  const contentIndex = buildContentRapidIdIndex(contents);
  const orderedContents = comboItems
    .map((item) => findContentByRapidIdIndexed(contentIndex, contents, item.id) ?? item.content)
    .filter((content): content is Content => Boolean(content));

  return buildOrderedContentInsertPayload(orderedContents);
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
    if (item.isFile) {
      flushTextParts();
      previewFromItemsParts.push(getContentPlaceholder(item.content?.content_type));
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
 * returns to `combo-input` to add more items. A non-matching Rapid ID surfaces
 * an advisory not-found error after a short typing-pause debounce (no `+`/Enter
 * needed); the confirmed error set on `+`/Enter still drives replace-on-error.
 *
 * @param callbacks - Optional lifecycle callbacks for activation, cancellation, etc.
 * @returns Current combo state, selected IDs, preview text, and cancel function.
 */
export function useComboInsert(callbacks?: ComboInsertCallbacks) {
  const contents = useContentDataStore((state) => state.contents);
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const setInputMode = useInputModeStore((state) => state.setInputMode);
  const autoAppendComboSpace = useUiPreferencesStore((state) => state.autoAppendComboSpace);

  const contentIndex = useContentRapidIdIndex(contents);
  const shouldSkipKeyEvent = useKeyboardInputGuard();

  const comboState = useComboStore((state) => state.comboState);
  const comboError = useComboStore((state) => state.error);
  const advisoryError = useComboStore((state) => state.advisoryError);

  const activateComboMode = useComboStore((state) => state.activateComboMode);
  const exitComboMode = useComboStore((state) => state.exitComboMode);
  const enterAssembleStateStore = useComboStore((state) => state.enterAssembleState);
  const returnToNormal = useComboStore((state) => state.returnToNormal);
  const returnToComboInput = useComboStore((state) => state.returnToComboInput);

  const removeLastSelectedId = useComboStore((state) => state.removeLastSelectedId);

  const enterAssembleState = useCallback(() => {
    const { comboItems } = useComboStore.getState();
    const comboResult = buildComboResultFromItems(comboItems);
    enterAssembleStateStore(comboResult);
  }, [enterAssembleStateStore]);

  const [currentIdBuffer, setCurrentIdBuffer] = useState("");
  const currentIdBufferRef = useRef("");
  const isHandlingActionRef = useRef(false);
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
      setError({ key: "comboIndicator.notFound", params: { id: String(targetId) } });
      return false;
    }
  }, [idBuffer, contentIndex, contents, clearIdBuffer]);

  const cancelCombo = useCallback(() => {
    clearIdBuffer();
    exitComboMode();
    setInputMode("normal");
    callbacksRef.current?.onCancelled?.();
  }, [clearIdBuffer, exitComboMode, setInputMode]);

  const performComboInsert = useCallback(async (templateValues?: TemplateValues): Promise<void> => {
    const store = useComboStore.getState();

    if (store.isInserting) {
      return;
    }

    if (!store.comboResult) {
      store.setError({ key: "No content selected for insertion" });
      return;
    }

    const { parts } = store.comboResult;

    if (parts.length === 0) {
      if (store.comboItems.length > 0) {
        store.resetComboState();
        return;
      }
      store.setError({ key: "Assembled content is empty" });
      return;
    }

    try {
      useComboStore.setState({ isInserting: true, error: null });

      const result = await executeOrderedInsertPayload(
        {
          text: store.comboResult.text,
          templateText: store.comboResult.templateText,
          contentIds: store.comboResult.contentIds,
          parts,
        },
        { cancelledResult: null, templateValues: templateValues ?? EMPTY_TEMPLATE_VALUES },
      );

      if (!result) {
        store.resetComboState();
        return;
      }

      if (result.success) {
        playSound("/sounds/success-2.mp3");
        store.resetComboState();
      } else if (result.needs_manual_paste) {
        store.exitComboMode();
        const manualPasteError: ComboError = { key: result.message };
        useComboStore.setState({ error: manualPasteError });
        // Schedule error clear after 3 seconds
        setTimeout(() => {
          const current = useComboStore.getState();
          if (current.error?.key === result.message) {
            useComboStore.setState({ error: null });
          }
        }, 3000);
      } else {
        store.setError({ key: result.message || "Insert operation failed" });
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Failed to insert content";
      store.setError({ key: errorMessage });
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (shouldSkipKeyEvent(e)) {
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
        performInsert: performComboInsert,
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
      performComboInsert,
      flushIdBuffer,
      idBuffer,
      cancelCombo,
      clearIdBuffer,
      shouldSkipAction,
      shouldSkipKeyEvent,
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

  const handleLibraryChange = useCallback(() => {
    isHandlingActionRef.current = false;
    clearIdBuffer();

    if (useComboStore.getState().comboState !== "normal") {
      returnToNormal();
      setInputMode("normal");
      callbacksRef.current?.onCancelled?.();
    }
  }, [clearIdBuffer, returnToNormal, setInputMode]);

  useLibraryChangeReset(selectedLibraryId, handleLibraryChange);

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

  const fileCount = useMemo(() => previewItems.filter((item) => item.isFile).length, [previewItems]);

  const displayCount = previewItems.length;

  // ============================================================================
  // Debounced not-found detection — enters the error flow without requiring a
  // separator/Enter. While the user is actively typing, the timer keeps
  // resetting (no false positive mid-prefix). Only after a typing pause does
  // the advisory not-found error surface. Confirmed errors (store.error, set
  // on `+`/Enter flush) take precedence over the advisory one.
  // ============================================================================

  useEffect(() => {
    const clearAdvisory = () => {
      const store = useComboStore.getState();
      if (store.advisoryError) {
        store.setAdvisoryError(null);
      }
    };

    // Leaving combo-input, or buffer empty/matched → no advisory error.
    if (comboState !== "combo-input" || !currentIdBuffer || pendingPreviewItem) {
      clearAdvisory();
      return;
    }

    const targetId = idBuffer.parseRapidId();
    if (targetId === null) {
      clearAdvisory();
      return;
    }

    // Non-empty, parseable, unmatched. Clear any stale advisory from a prior
    // pause, then debounce surfacing a fresh one — so active typing never
    // shows a stale "not found" while the new buffer is still being evaluated.
    clearAdvisory();

    const timer = setTimeout(() => {
      const store = useComboStore.getState();
      // A confirmed error (e.g. user pressed `+`/Enter) takes precedence.
      if (store.error) {
        return;
      }
      store.setAdvisoryError({ key: "comboIndicator.notFound", params: { id: String(targetId) } });
    }, RAPID_ID_NOT_FOUND_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [currentIdBuffer, pendingPreviewItem, comboState, idBuffer]);

  return {
    comboState,
    selectedIds,
    displayCount,
    previewText,
    error: comboError ?? advisoryError,
    isInserting,
    fileCount,
    currentIdBuffer,
    cancel: cancelCombo,
  };
}
