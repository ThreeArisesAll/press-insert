/**
 * Quick Insert Hook
 * Implements number keys 0-9 for quick content location
 *
 * Features:
 * - Listens for number keys 0-9 input
 * - 1.5 second debounce timer
 * - Continuous input detection and accumulation logic
 * - Locate and highlight content by ID
 * - Escape key to cancel
 * - Arrow keys to cancel and navigate
 */

import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import { useAppStore } from "../store/useAppStore";
import { useModalStore } from "../store/useModalStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { setSelectedContentIdInStores } from "../store/selectedContentSync";
import type { Content } from "../types";
import {
  buildContentDisplayIdIndex,
  findContentByDisplayId,
  findContentByDisplayIdIndexed,
  getContentDisplayId,
} from "../utils/contentDisplayId";
import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys";
import { createDisplayIdBufferController } from "../utils/displayIdBuffer";
import { executeContentInsert } from "../utils/insertExecution";
import { shouldIgnoreKeyboardTarget } from "../utils/keyboardTarget";
import { useGlobalKeydown } from "./useGlobalKeydown";

// ============================================================================
// Type Definitions
// ============================================================================

/**
 * Location state
 */
export type LocateState = "idle" | "inputting" | "located" | "not-found";

/**
 * Location result
 */
export interface LocateResult {
  state: LocateState;
  inputBuffer: string;
  matchedContent: Content | null;
  isInvalid: boolean;
}

/**
 * Quick Insert callbacks
 */
export interface QuickInsertCallbacks {
  /** Located successfully callback */
  onLocated?: (content: Content) => void;
  /** Not found callback */
  onNotFound?: (input: string) => void;
  /** Insert failed callback */
  onInsertError?: (error: unknown) => void;
  /** Cancel locate callback */
  onCancelled?: () => void;
  /** Input state change callback */
  onInputChanged?: (result: LocateResult) => void;
}

type UseQuickInsertResult = LocateResult & {
  cancel: () => void;
};

// ============================================================================
// Constants Definition
// ============================================================================

/** Debounce timer delay (milliseconds) */
const DEBOUNCE_DELAY = 1500;
/** Max digits for quick insert input */
const MAX_QUICK_INSERT_LENGTH = 6;

/** Cancel keys */
const CANCEL_KEYS = ["Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

/** Backspace key */
const BACKSPACE_KEY = "Backspace";
/** Enter key */
const ENTER_KEY = "Enter";

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Quick Insert Hook
 *
 * @param callbacks - Locate callback functions
 * @returns Locate result and control methods
 */
export function useQuickInsert(callbacks?: QuickInsertCallbacks): UseQuickInsertResult {
  // Use selective selectors to subscribe to specific state
  const inputBuffer = useAppStore((state) => state.inputBuffer);
  const contents = useAppStore((state) => state.contents);
  const selectedLibraryId = useAppStore((state) => state.selectedLibraryId);
  const isLocateMode = useAppStore((state) => state.isLocateMode);
  const setInputMode = useAppStore((state) => state.setInputMode);
  const setInputBuffer = useAppStore((state) => state.setInputBuffer);
  const setIsLocateMode = useAppStore((state) => state.setIsLocateMode);
  const enqueueNotification = useNotificationStore((state) => state.enqueue);

  // Keep timer type compatible across browser/node typings (vitest + app runtime).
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
    return buildContentDisplayIdIndex(contents);
  }, [contents]);
  const contentIndexRef = useRef(contentIndex);
  const getLocateBuffer = useCallback((): string => {
    return useAppStore.getState().inputBuffer;
  }, []);
  const setLocateBuffer = useCallback(
    (nextBuffer: string): void => {
      setInputBuffer(nextBuffer);
    },
    [setInputBuffer]
  );
  const idBuffer = useMemo(() => {
    return createDisplayIdBufferController(
      {
        getValue: getLocateBuffer,
        setValue: setLocateBuffer,
      },
      MAX_QUICK_INSERT_LENGTH
    );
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
      emitInputChanged({
        state: "inputting",
        inputBuffer: nextBuffer,
        matchedContent: null,
        isInvalid: false,
      });
      updateLocateState("inputting");
      setMatchedContentState(null);
      setIsInvalidState(false);
    },
    [emitInputChanged, updateLocateState]
  );

  const setNotFoundState = useCallback(
    (buffer: string, isInvalid: boolean): void => {
      updateLocateState("not-found");
      setMatchedContentState(null);
      setIsInvalidState(isInvalid);
      emitInputChanged({
        state: "not-found",
        inputBuffer: buffer,
        matchedContent: null,
        isInvalid,
      });
    },
    [emitInputChanged, updateLocateState]
  );

  /**
   * Clear debounce timer
   */
  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  /**
   * Reset locate state
   */
  const resetLocateState = useCallback(() => {
    clearDebounceTimer();
    idBuffer.clear();
    setIsLocateMode(false);
    updateLocateState("idle");
    setMatchedContentState(null);
    setIsInvalidState(false);
    // Reset inputMode to 'normal' when locate state is reset
    setInputMode("normal");
  }, [clearDebounceTimer, idBuffer, setInputMode, setIsLocateMode, updateLocateState]);

  /**
   * Start debounce timer
   */
  const startDebounceTimer = useCallback(() => {
    clearDebounceTimer();
    debounceTimerRef.current = setTimeout(() => {
      // Timer expired, only locate (do not insert before Enter confirmation)
      debounceTimerRef.current = null;
      void performLocateRef.current(false);
    }, DEBOUNCE_DELAY);
  }, [clearDebounceTimer]);

  /**
   * Execute locate logic
   */
  const performLocate = useCallback(
    async (shouldInsert: boolean) => {
      if (isLocatingRef.current) {
        return;
      }

      isLocatingRef.current = true;

      const latestContents = useAppStore.getState().contents;
      const currentBuffer = idBuffer.getValue();

      try {
        if (!currentBuffer) {
          resetLocateState();
          callbacksRef.current?.onCancelled?.();
          return;
        }

        const targetId = idBuffer.parseDisplayId();
        if (targetId === null) {
          // Keep locate mode active and surface invalid state until user explicitly cancels or edits.
          setIsLocateMode(true);
          setInputMode("locate");
          setNotFoundState(currentBuffer, true);
          return;
        }

        // Find matching content by user-visible ID using indexed lookup first.
        const matchedContent = findContentByDisplayIdIndexed(
          contentIndexRef.current,
          latestContents,
          targetId
        );

        if (matchedContent) {
          // Found matching content. Always sync selection first.
          setSelectedContentIdInStores(matchedContent.id);
          updateLocateState("located");
          setMatchedContentState(matchedContent);
          setIsInvalidState(false);

          // Notify callback (for UI feedback)
          callbacksRef.current?.onLocated?.(matchedContent);
          emitInputChanged({
            state: "located",
            inputBuffer: currentBuffer,
            matchedContent,
            isInvalid: false,
          });

          if (shouldInsert) {
            setIsLocateMode(false);

            // Reset state first
            clearDebounceTimer();
            idBuffer.clear();
            setInputMode("normal");
            updateLocateState("idle");
            setMatchedContentState(null);
            setIsInvalidState(false);

            try {
              const result = await executeContentInsert(matchedContent.id, {
                content: matchedContent,
              });
              if (result?.needs_manual_paste) {
                enqueueNotification({
                  message:
                    result.message ||
                    "Manual paste required. Press your configured paste shortcut to paste.",
                  type: "info",
                });
              }
            } catch (error) {
              console.error("[useQuickInsert] Failed to insert content:", error);
              callbacksRef.current?.onInsertError?.(error);
            }
          }
        } else {
          // No matching content found. Keep locate mode active and keep input visible.
          setIsLocateMode(true);
          clearDebounceTimer();
          setInputMode("locate");
          updateLocateState("not-found");
          setMatchedContentState(null);
          setIsInvalidState(false);

          callbacksRef.current?.onNotFound?.(currentBuffer);
          emitInputChanged({
            state: "not-found",
            inputBuffer: currentBuffer,
            matchedContent: null,
            isInvalid: false,
          });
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
    ]
  );

  performLocateRef.current = performLocate;

  /**
   * Cancel locate
   */
  const cancel = useCallback(() => {
    if (useAppStore.getState().isLocateMode) {
      resetLocateState();
      callbacksRef.current?.onCancelled?.();
    }
  }, [resetLocateState]);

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
      const latestInputMode = useAppStore.getState().inputMode;

      // Handle number key input
      if (isDigitKey(key)) {
        // Always read the latest input mode from the store so combo activation
        // cannot lose the first digit before React re-renders.
        if (latestInputMode === "combo") {
          // Let combo insert handle this key
          return;
        }

        if (!useAppStore.getState().isLocateMode && latestInputMode !== "normal") {
          return;
        }

        e.preventDefault();
        e.stopPropagation(); // CRITICAL: Stop event from reaching other listeners like useComboInsert

        if (!useAppStore.getState().isLocateMode) {
          setIsLocateMode(true);
          setInputMode("locate");
        }

        // After a not-found result, the next digit should start a fresh ID
        // instead of extending the invalid one the user just typed.
        const digit = DIGIT_KEY_MAP[key];
        const shouldReplaceBuffer =
          useAppStore.getState().isLocateMode && locateStateRef.current === "not-found";
        const newBuffer = idBuffer.appendDigit(digit, { replace: shouldReplaceBuffer });

        if (newBuffer !== null) {
          setInputtingState(newBuffer);

          // Restart debounce timer
          startDebounceTimer();
        }
        return;
      }

      // Handle cancel keys
      if (CANCEL_KEYS.includes(key)) {
        if (useAppStore.getState().isLocateMode) {
          e.preventDefault();

          // If arrow key, may need to handle navigation
          if (key.startsWith("Arrow")) {
            cancel();
            // Let event continue to propagate for navigation
          } else {
            cancel();
            e.stopPropagation();
          }
        }
        return;
      }

      // Handle Backspace key
      if (key === BACKSPACE_KEY && useAppStore.getState().isLocateMode) {
        e.preventDefault();
        const currentBuffer = idBuffer.getValue();

        if (currentBuffer.length > 1) {
          const newBuffer = idBuffer.backspace();
          setInputtingState(newBuffer);

          // Restart debounce timer
          startDebounceTimer();
        } else {
          // Buffer empty, cancel locate
          cancel();
        }
        return;
      }

      // Handle Enter key - execute locate immediately
      if (key === ENTER_KEY && useAppStore.getState().isLocateMode) {
        e.preventDefault();
        if (isLocatingRef.current) {
          return;
        }
        void performLocate(true);
      }
    },
    [
      idBuffer,
      setInputMode,
      setInputtingState,
      performLocate,
      startDebounceTimer,
      cancel,
      setIsLocateMode,
    ]
  );

  useGlobalKeydown(handleKeyDown, { priority: 60 });

  useEffect(() => {
    if (lastLibraryIdRef.current === selectedLibraryId) {
      return;
    }

    lastLibraryIdRef.current = selectedLibraryId;
    const latestState = useAppStore.getState();
    if (
      latestState.isLocateMode ||
      idBuffer.hasValue() ||
      latestState.inputMode === "locate"
    ) {
      resetLocateState();
    }
  }, [idBuffer, selectedLibraryId, resetLocateState]);

  /**
   * Cleanup on component unmount
   */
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

/**
 * Check if valid content ID
 */
export function isValidContentId(id: number, contents: Content[]): boolean {
  return contents.some((c) => getContentDisplayId(c) === id);
}

/**
 * Get content by user-visible ID
 */
export function getContentByIndex(index: number, contents: Content[]): Content | null {
  return findContentByDisplayId(contents, index);
}

/**
 * Format input buffer for display
 */
export function formatInputBuffer(buffer: string, maxLength = 10): string {
  if (buffer.length <= maxLength) {
    return buffer;
  }
  return buffer.slice(0, maxLength) + "...";
}
