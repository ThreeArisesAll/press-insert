import { useEffect, useCallback, useMemo, useRef } from "react";
import { useInputModeStore } from "../store/useInputModeStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { useQuickInsertStore, type QuickInsertFlowState, type QuickInsertError } from "../store/useQuickInsertStore";
import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getContentPlaceholder } from "../utils/contentType";
import { findContentByRapidId, findContentByRapidIdIndexed, getContentRapidId } from "../utils/contentRapidId";
import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys";
import { createRapidIdBufferController } from "../utils/rapidIdBuffer";
import { executeContentInsert } from "../utils/insertExecution";
import { playSound } from "../utils/sound";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./useGlobalKeydown";
import { useContentRapidIdIndex } from "./useContentRapidIdIndex";
import { useKeyboardInputGuard } from "./useKeyboardInputGuard";
import { useLibraryChangeReset } from "./useLibraryChangeReset";

// ============================================================================
// Type Definitions
// ============================================================================

export type { QuickInsertFlowState, QuickInsertError } from "../store/useQuickInsertStore";

export interface QuickInsertCallbacks {
  onNotFound?: (input: string) => void;
  onInsertError?: (error: unknown) => void;
  onCancelled?: () => void;
}

export interface UseQuickInsertResult {
  quickInsertState: QuickInsertFlowState;
  currentIdBuffer: string;
  previewText: string;
  error: QuickInsertError | null;
  isInserting: boolean;
  filePath: string | null;
  isFile: boolean;
  cancel: () => void;
}

// ============================================================================
// Constants Definition
// ============================================================================

const CANCEL_KEYS = ["Escape"];
const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const BACKSPACE_KEY = "Backspace";
const ENTER_KEY = "Enter";

/**
 * Delay (ms) before a non-matching Rapid ID surfaces an advisory not-found
 * error while the user pauses typing. Chosen to be long enough that active
 * typing never trips a false positive, but short enough to feel immediate.
 */
export const RAPID_ID_NOT_FOUND_DEBOUNCE_MS = 1000;

// ============================================================================
// Hook Implementation
// ============================================================================

/**
 * Hook for quick insert — lets users insert a content item by typing its
 * Rapid ID digits and pressing Enter.
 *
 * State machine (mirrors useComboInsert architecture):
 *   normal → inputting  : user presses digit key
 *   inputting → insert  : user presses Enter (resolve + insert in one step)
 *   inputting + advisory error : user pauses on a non-matching Rapid ID
 *                                 (debounced; stays inputting, no Enter needed)
 *   inputting + error   : user presses Enter with no match (confirmed error)
 *   insert → normal     : insert completes
 *   any → normal        : Escape, library change
 *
 * Unlike the old locate-based flow:
 * - No "located" intermediate state (resolve + insert in a single step)
 * - No list-highlight side-effect (no setSelectedContentId)
 * - Live preview is computed via useMemo (like combo's pendingPreviewItem)
 * - Debounced advisory not-found error surfaces without requiring Enter
 *   (a separate advisoryError state; confirmed error still set on Enter and
 *   drives the replace-on-error buffer behavior)
 *
 * @param callbacks - Optional lifecycle callbacks.
 * @returns Current state, buffer, preview text, error, and cancel function.
 */
export function useQuickInsert(callbacks?: QuickInsertCallbacks): UseQuickInsertResult {
  // ── Zustand store state ────────────────────────────────────────────────────
  const quickInsertState = useQuickInsertStore((s) => s.quickInsertState);
  const isInserting = useQuickInsertStore((s) => s.isInserting);
  const error = useQuickInsertStore((s) => s.error);
  const advisoryError = useQuickInsertStore((s) => s.advisoryError);
  const activateInputMode = useQuickInsertStore((s) => s.activateInputMode);

  // ── Input mode store (key arbitration) ─────────────────────────────────────
  const inputBuffer = useInputModeStore((s) => s.inputBuffer);
  const setInputMode = useInputModeStore((s) => s.setInputMode);
  const setInputBuffer = useInputModeStore((s) => s.setInputBuffer);
  const setIsLocateMode = useInputModeStore((s) => s.setIsLocateMode);

  // ── Content data ───────────────────────────────────────────────────────────
  const contents = useContentDataStore((s) => s.contents);
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const enqueueNotification = useNotificationStore((s) => s.enqueue);

  // ── Guards & indices ───────────────────────────────────────────────────────
  const shouldSkipKeyEvent = useKeyboardInputGuard();
  const contentIndex = useContentRapidIdIndex(contents);
  const contentIndexRef = useRef(contentIndex);
  useEffect(() => {
    contentIndexRef.current = contentIndex;
  }, [contentIndex]);

  // ── Buffer controller ──────────────────────────────────────────────────────
  const getLocateBuffer = useCallback((): string => useInputModeStore.getState().inputBuffer, []);
  const setLocateBuffer = useCallback(
    (nextBuffer: string): void => {
      setInputBuffer(nextBuffer);
    },
    [setInputBuffer],
  );
  const idBuffer = useMemo(
    () => createRapidIdBufferController({ getValue: getLocateBuffer, setValue: setLocateBuffer }),
    [getLocateBuffer, setLocateBuffer],
  );

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  // ============================================================================
  // Cancel
  // ============================================================================

  const cancel = useCallback(() => {
    const store = useQuickInsertStore.getState();
    if (store.quickInsertState === "normal" || store.isInserting) {
      return;
    }
    idBuffer.clear();
    setIsLocateMode(false);
    setInputMode("normal");
    store.resetState();
    callbacksRef.current?.onCancelled?.();
  }, [idBuffer, setIsLocateMode, setInputMode]);

  // ============================================================================
  // Commit Insert (on Enter) — resolve + insert in a single step
  // ============================================================================

  const commitInsert = useCallback(async () => {
    const store = useQuickInsertStore.getState();
    if (store.isInserting) {
      return;
    }

    const latestContents = useContentDataStore.getState().contents;
    const currentBuffer = idBuffer.getValue();

    if (!currentBuffer) {
      cancel();
      return;
    }

    const targetId = idBuffer.parseRapidId();
    if (targetId === null) {
      store.setError({ key: "inputIndicator.invalidId" });
      return;
    }

    const matchedContent = findContentByRapidIdIndexed(contentIndexRef.current, latestContents, targetId);

    if (!matchedContent) {
      store.setError({ key: "inputIndicator.notFound", params: { id: String(targetId) } });
      callbacksRef.current?.onNotFound?.(currentBuffer);
      return;
    }

    // Found — enter insert state and execute (no "located" intermediate state)
    store.enterInsertState();
    idBuffer.clear();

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
    } catch (err) {
      console.error("[useQuickInsert] Failed to insert content:", err);
      callbacksRef.current?.onInsertError?.(err);
    } finally {
      useQuickInsertStore.getState().returnToNormal();
    }
  }, [cancel, contentIndexRef, idBuffer, enqueueNotification]);

  // ============================================================================
  // Key Handler
  // ============================================================================

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (shouldSkipKeyEvent(e)) {
        return;
      }

      const key = e.key;
      const latestInputMode = useInputModeStore.getState().inputMode;
      const store = useQuickInsertStore.getState();

      // Block all keys during insert
      if (store.isInserting) {
        e.preventDefault();
        return;
      }

      // ── Digit key ────────────────────────────────────────────────────────
      if (isDigitKey(key)) {
        if (latestInputMode === "combo") {
          return;
        }

        if (store.quickInsertState === "normal" && latestInputMode !== "normal") {
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        if (store.quickInsertState === "normal") {
          setIsLocateMode(true);
          setInputMode("locate");
          activateInputMode();
        }

        const digit = DIGIT_KEY_MAP[key];
        const shouldReplaceBuffer = store.error !== null;
        const newBuffer = idBuffer.appendDigit(digit, { replace: shouldReplaceBuffer });

        // Clear error on new digit, ensure inputting state
        if (store.error) {
          store.setError(null);
        }
        if (store.advisoryError) {
          store.setAdvisoryError(null);
        }
        if (store.quickInsertState !== "inputting") {
          store.activateInputMode();
        }

        // inputBuffer in useInputModeStore is updated by idBuffer.appendDigit;
        // live preview (matchedContent) is computed via useMemo from inputBuffer
        void newBuffer; // buffer already stored in useInputModeStore
        return;
      }

      // ── Arrow keys ───────────────────────────────────────────────────────
      if (ARROW_KEYS.includes(key)) {
        if (store.quickInsertState !== "normal") {
          e.preventDefault();
          stopGlobalKeydownDispatch(e);
        }
        return;
      }

      // ── Escape ───────────────────────────────────────────────────────────
      if (CANCEL_KEYS.includes(key)) {
        if (store.quickInsertState !== "normal") {
          e.preventDefault();
          playSound("/sounds/cancel-2.mp3");
          cancel();
          e.stopPropagation();
        }
        return;
      }

      // ── Backspace ────────────────────────────────────────────────────────
      if (key === BACKSPACE_KEY && store.quickInsertState !== "normal") {
        e.preventDefault();
        const currentBuffer = idBuffer.getValue();

        if (currentBuffer.length > 1) {
          idBuffer.backspace();
          if (store.error) {
            store.setError(null);
          }
          if (store.advisoryError) {
            store.setAdvisoryError(null);
          }
        } else {
          cancel();
        }
        return;
      }

      // ── Enter ────────────────────────────────────────────────────────────
      if (key === ENTER_KEY && store.quickInsertState !== "normal") {
        e.preventDefault();
        void commitInsert();
      }
    },
    [shouldSkipKeyEvent, setIsLocateMode, setInputMode, activateInputMode, idBuffer, cancel, commitInsert],
  );

  useGlobalKeydown(handleKeyDown, { priority: 60 });

  // ============================================================================
  // Cleanup effect — when state returns to normal, clean up mode flags
  // ============================================================================

  useEffect(() => {
    if (quickInsertState === "normal") {
      idBuffer.clear();
      const inputModeState = useInputModeStore.getState();
      if (inputModeState.isLocateMode) {
        setIsLocateMode(false);
      }
      if (inputModeState.inputMode === "locate") {
        setInputMode("normal");
      }
    }
  }, [quickInsertState, idBuffer, setIsLocateMode, setInputMode]);

  // ============================================================================
  // Library change reset
  // ============================================================================

  const handleLibraryChange = useCallback(() => {
    const store = useQuickInsertStore.getState();
    const inputModeState = useInputModeStore.getState();
    if (store.quickInsertState !== "normal" || idBuffer.hasValue() || inputModeState.inputMode === "locate") {
      cancel();
    }
  }, [cancel, idBuffer]);

  useLibraryChangeReset(selectedLibraryId, handleLibraryChange);

  // ============================================================================
  // Derived values — live preview (like combo's pendingPreviewItem)
  // ============================================================================

  const matchedContent = useMemo<Content | null>(() => {
    if (quickInsertState === "normal" || quickInsertState === "insert") {
      return null;
    }
    if (!inputBuffer) {
      return null;
    }
    const targetId = parseInt(inputBuffer, 10);
    if (isNaN(targetId)) {
      return null;
    }
    return findContentByRapidIdIndexed(contentIndex, contents, targetId);
  }, [quickInsertState, inputBuffer, contentIndex, contents]);

  const previewText = useMemo(() => {
    if (!matchedContent) {
      return "";
    }
    if (matchedContent.content_type === CONTENT_TYPE.TEXT) {
      return matchedContent.text_value || "";
    }
    if (matchedContent.content_type === CONTENT_TYPE.URL) {
      return matchedContent.url_value || "";
    }
    return getContentPlaceholder(matchedContent.content_type);
  }, [matchedContent]);

  const isFile = matchedContent?.content_type === CONTENT_TYPE.FILE;
  const filePath = isFile ? (matchedContent?.file_path ?? null) : null;

  // ============================================================================
  // Debounced not-found detection — enters the error flow without requiring
  // Enter. While the user is actively typing, the timer keeps resetting (no
  // false positive mid-prefix). Only after a typing pause does the advisory
  // not-found error surface. Confirmed errors (store.error, set on Enter)
  // take precedence over the advisory one.
  // ============================================================================

  useEffect(() => {
    const clearAdvisory = () => {
      const store = useQuickInsertStore.getState();
      if (store.advisoryError) {
        store.setAdvisoryError(null);
      }
    };

    // Leaving inputting, or buffer empty/matched → no advisory error.
    if (quickInsertState !== "inputting" || !inputBuffer || matchedContent) {
      clearAdvisory();
      return;
    }

    const targetId = parseInt(inputBuffer, 10);
    if (Number.isNaN(targetId)) {
      clearAdvisory();
      return;
    }

    // Non-empty, parseable, unmatched. Clear any stale advisory from a prior
    // pause, then debounce surfacing a fresh one — so active typing never
    // shows a stale "not found" while the new buffer is still being evaluated.
    clearAdvisory();

    const timer = setTimeout(() => {
      const store = useQuickInsertStore.getState();
      // A confirmed error (e.g. user pressed Enter) takes precedence.
      if (store.error) {
        return;
      }
      store.setAdvisoryError({ key: "inputIndicator.notFound", params: { id: String(targetId) } });
    }, RAPID_ID_NOT_FOUND_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [inputBuffer, matchedContent, quickInsertState]);

  // ============================================================================
  // Return
  // ============================================================================

  return {
    quickInsertState,
    currentIdBuffer: inputBuffer,
    previewText,
    error: error ?? advisoryError,
    isInserting,
    filePath,
    isFile,
    cancel,
  };
}

// ============================================================================
// Utility Functions (kept for backward compatibility)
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
