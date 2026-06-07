import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import { useInputModeStore } from "../store/useInputModeStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useModalStore } from "../store/useModalStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { setSelectedContentIdInStores } from "../store/selectedContentSync";
import type { Content } from "../types";
import {
  buildContentRapidIdIndex,
  findContentByRapidId,
  findContentByRapidIdIndexed,
  getContentRapidId,
} from "../utils/contentRapidId";
import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys";
import { createRapidIdBufferController } from "../utils/rapidIdBuffer";
import { executeContentInsert } from "../utils/insertExecution";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { playSound } from "../utils/sound";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./useGlobalKeydown";

// ============================================================================
// Type Definitions
// ============================================================================

export type LocateState = "idle" | "inputting" | "located" | "not-found";

export interface LocateResult {
  state: LocateState;
  inputBuffer: string;
  matchedContent: Content | null;
  isInvalid: boolean;
}

export interface QuickInsertCallbacks {
  onLocated?: (content: Content) => void;
  onNotFound?: (input: string) => void;
  onInsertError?: (error: unknown) => void;
  onCancelled?: () => void;
  onInputChanged?: (result: LocateResult) => void;
}

type UseQuickInsertResult = LocateResult & { cancel: () => void };

// ============================================================================
// Constants Definition
// ============================================================================

const DEBOUNCE_DELAY = 1500;
const CANCEL_KEYS = ["Escape"];
const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const BACKSPACE_KEY = "Backspace";
const ENTER_KEY = "Enter";

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Hook for quick-locate insert — lets users find and insert a content item
 * by typing its Rapid ID digits.
 *
 * Flow:
 *   1. User presses digit keys → enters locate mode, builds ID buffer
 *   2. After a debounce (1.5s) or `Enter`, resolves the buffer to a content item
 *   3. If found: highlights the item; on `Enter` executes the insert
 *   4. If not found: shows not-found state, allows re-typing
 *   5. `Escape` or `Backspace` on single-char buffer cancels locate mode
 *
 * Library changes automatically reset the locate state.
 *
 * @param callbacks - Optional lifecycle callbacks for locate, not-found, insert error, etc.
 * @returns Current locate state, input buffer, matched content, and cancel function.
 */
export function useQuickInsert(callbacks?: QuickInsertCallbacks): UseQuickInsertResult {
  const inputBuffer = useInputModeStore((state) => state.inputBuffer);
  const contents = useContentDataStore((state) => state.contents);
  const selectedLibraryId = useLibraryStore((state) => state.selectedLibraryId);
  const isLocateMode = useInputModeStore((state) => state.isLocateMode);
  const setInputMode = useInputModeStore((state) => state.setInputMode);
  const setInputBuffer = useInputModeStore((state) => state.setInputBuffer);
  const setIsLocateMode = useInputModeStore((state) => state.setIsLocateMode);
  const enqueueNotification = useNotificationStore((state) => state.enqueue);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLocatingRef = useRef(false);
  const lastLibraryIdRef = useRef<number | null>(selectedLibraryId);
  const performLocateRef = useRef<(shouldInsert: boolean) => Promise<void>>(async () => {});
  const callbacksRef = useRef(callbacks);
  const [locateState, setLocateState] = useState<LocateState>("idle");
  const [matchedContentState, setMatchedContentState] = useState<Content | null>(null);
  const [isInvalidState, setIsInvalidState] = useState(false);
  const locateStateRef = useRef<LocateState>("idle");
  const contentIndex = useMemo(() => {
    return buildContentRapidIdIndex(contents);
  }, [contents]);
  const contentIndexRef = useRef(contentIndex);
  const getLocateBuffer = useCallback((): string => {
    return useInputModeStore.getState().inputBuffer;
  }, []);
  const setLocateBuffer = useCallback(
    (nextBuffer: string): void => {
      setInputBuffer(nextBuffer);
    },
    [setInputBuffer],
  );
  const idBuffer = useMemo(() => {
    return createRapidIdBufferController({ getValue: getLocateBuffer, setValue: setLocateBuffer });
  }, [getLocateBuffer, setLocateBuffer]);

  useEffect(() => {
    contentIndexRef.current = contentIndex;
  }, [contentIndex]);

  callbacksRef.current = callbacks;

  const updateLocateState = useCallback((nextState: LocateState): void => {
    locateStateRef.current = nextState;
    setLocateState(nextState);
  }, []);

  const emitInputChanged = useCallback((result: LocateResult): void => {
    callbacksRef.current?.onInputChanged?.(result);
  }, []);

  const setInputtingState = useCallback(
    (nextBuffer: string): void => {
      emitInputChanged({ state: "inputting", inputBuffer: nextBuffer, matchedContent: null, isInvalid: false });
      updateLocateState("inputting");
      setMatchedContentState(null);
      setIsInvalidState(false);
    },
    [emitInputChanged, updateLocateState],
  );

  const setNotFoundState = useCallback(
    (buffer: string, isInvalid: boolean): void => {
      updateLocateState("not-found");
      setMatchedContentState(null);
      setIsInvalidState(isInvalid);
      emitInputChanged({ state: "not-found", inputBuffer: buffer, matchedContent: null, isInvalid });
    },
    [emitInputChanged, updateLocateState],
  );

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const resetLocateState = useCallback(() => {
    clearDebounceTimer();
    idBuffer.clear();
    setIsLocateMode(false);
    updateLocateState("idle");
    setMatchedContentState(null);
    setIsInvalidState(false);
    setInputMode("normal");
  }, [clearDebounceTimer, idBuffer, setInputMode, setIsLocateMode, updateLocateState]);

  const startDebounceTimer = useCallback(() => {
    clearDebounceTimer();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void performLocateRef.current(false);
    }, DEBOUNCE_DELAY);
  }, [clearDebounceTimer]);

  const performLocate = useCallback(
    async (shouldInsert: boolean) => {
      if (isLocatingRef.current) {
        return;
      }

      isLocatingRef.current = true;

      const latestContents = useContentDataStore.getState().contents;
      const currentBuffer = idBuffer.getValue();

      try {
        if (!currentBuffer) {
          resetLocateState();
          callbacksRef.current?.onCancelled?.();
          return;
        }

        const targetId = idBuffer.parseRapidId();
        if (targetId === null) {
          setIsLocateMode(true);
          setInputMode("locate");
          setNotFoundState(currentBuffer, true);
          return;
        }

        const matchedContent = findContentByRapidIdIndexed(contentIndexRef.current, latestContents, targetId);

        if (matchedContent) {
          setSelectedContentIdInStores(matchedContent.id);
          updateLocateState("located");
          setMatchedContentState(matchedContent);
          setIsInvalidState(false);

          callbacksRef.current?.onLocated?.(matchedContent);
          emitInputChanged({ state: "located", inputBuffer: currentBuffer, matchedContent, isInvalid: false });

          if (shouldInsert) {
            setIsLocateMode(false);

            clearDebounceTimer();
            idBuffer.clear();
            setInputMode("normal");
            updateLocateState("idle");
            setMatchedContentState(null);
            setIsInvalidState(false);

            try {
              const result = await executeContentInsert(matchedContent.id, { content: matchedContent });
              if (result?.success) {
                playSound("/sounds/success-2.mp3");
              } else if (result?.needs_manual_paste) {
                enqueueNotification({
                  message: result.message || "Manual paste required. Press your configured paste shortcut to paste.",
                  type: "info",
                });
              }
            } catch (error) {
              console.error("[useQuickInsert] Failed to insert content:", error);
              callbacksRef.current?.onInsertError?.(error);
            }
          }
        } else {
          setIsLocateMode(true);
          clearDebounceTimer();
          setInputMode("locate");
          updateLocateState("not-found");
          setMatchedContentState(null);
          setIsInvalidState(false);

          callbacksRef.current?.onNotFound?.(currentBuffer);
          emitInputChanged({ state: "not-found", inputBuffer: currentBuffer, matchedContent: null, isInvalid: false });
        }
      } finally {
        isLocatingRef.current = false;
      }
    },
    [
      clearDebounceTimer,
      enqueueNotification,
      idBuffer,
      setInputMode,
      setIsLocateMode,
      setNotFoundState,
      emitInputChanged,
      resetLocateState,
      updateLocateState,
    ],
  );

  performLocateRef.current = performLocate;

  const cancel = useCallback(() => {
    if (useInputModeStore.getState().isLocateMode) {
      resetLocateState();
      callbacksRef.current?.onCancelled?.();
    }
  }, [resetLocateState]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (useModalStore.getState().isAnyModalOpen()) {
        return;
      }

      if (shouldIgnoreKeyboardTarget(e.target)) {
        return;
      }

      const key = e.key;
      const latestInputMode = useInputModeStore.getState().inputMode;

      if (isDigitKey(key)) {
        if (latestInputMode === "combo") {
          return;
        }

        if (!useInputModeStore.getState().isLocateMode && latestInputMode !== "normal") {
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        if (!useInputModeStore.getState().isLocateMode) {
          setIsLocateMode(true);
          setInputMode("locate");
        }

        const digit = DIGIT_KEY_MAP[key];
        const shouldReplaceBuffer = useInputModeStore.getState().isLocateMode && locateStateRef.current === "not-found";
        const newBuffer = idBuffer.appendDigit(digit, { replace: shouldReplaceBuffer });
        setInputtingState(newBuffer);
        startDebounceTimer();
        return;
      }

      if (ARROW_KEYS.includes(key)) {
        if (useInputModeStore.getState().isLocateMode) {
          e.preventDefault();
          stopGlobalKeydownDispatch(e);
        }
        return;
      }

      if (CANCEL_KEYS.includes(key)) {
        if (useInputModeStore.getState().isLocateMode) {
          e.preventDefault();
          playSound("/sounds/cancel-2.mp3");
          cancel();
          e.stopPropagation();
        }
        return;
      }

      if (key === BACKSPACE_KEY && useInputModeStore.getState().isLocateMode) {
        e.preventDefault();
        const currentBuffer = idBuffer.getValue();

        if (currentBuffer.length > 1) {
          const newBuffer = idBuffer.backspace();
          setInputtingState(newBuffer);
          startDebounceTimer();
        } else {
          cancel();
        }
        return;
      }

      if (key === ENTER_KEY && useInputModeStore.getState().isLocateMode) {
        e.preventDefault();
        if (isLocatingRef.current) {
          return;
        }
        void performLocate(true);
      }
    },
    [idBuffer, setInputMode, setInputtingState, performLocate, startDebounceTimer, cancel, setIsLocateMode],
  );

  useGlobalKeydown(handleKeyDown, { priority: 60 });

  useEffect(() => {
    if (lastLibraryIdRef.current === selectedLibraryId) {
      return;
    }

    lastLibraryIdRef.current = selectedLibraryId;
    const inputModeState = useInputModeStore.getState();
    if (inputModeState.isLocateMode || idBuffer.hasValue() || inputModeState.inputMode === "locate") {
      resetLocateState();
    }
  }, [idBuffer, selectedLibraryId, resetLocateState]);

  useEffect(() => {
    return () => {
      clearDebounceTimer();
      isLocatingRef.current = false;
    };
  }, [clearDebounceTimer]);

  return {
    state: isLocateMode ? locateState : "idle",
    inputBuffer,
    matchedContent: matchedContentState,
    isInvalid: isInvalidState,
    cancel,
  };
}

// ============================================================================
// Utility Functions
// ============================================================================

export function isValidContentId(id: number, contents: Content[]): boolean {
  return contents.some((c) => getContentRapidId(c) === id);
}

export function getContentByIndex(index: number, contents: Content[]): Content | null {
  return findContentByRapidId(contents, index);
}

export function formatInputBuffer(buffer: string, maxLength = 10): string {
  if (buffer.length <= maxLength) {
    return buffer;
  }
  return buffer.slice(0, maxLength) + "...";
}
