import { useEffect, useCallback, useMemo, useRef } from "react";
import { useInputModeStore } from "../store/useInputModeStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { useQuickInsertStore, type QuickInsertFlowState, type QuickInsertError } from "../store/useQuickInsertStore";
import type { Content } from "../types";
import { getContentPreviewText, isFileContent } from "../utils/contentType";
import { buildContentTokenIndex, findContentByToken } from "../utils/contentRapidId";
import { buildOrderedContentInsertPayload, executeOrderedContentInsert } from "../utils/insertExecution";
import {
  useAutoAppendMultiTokenSpace,
  useMultiTokenSeparator,
  useMultiTokenSentenceEnd,
} from "../store/useUiPreferencesStore";
import { playSound } from "../utils/sound";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./useGlobalKeydown";
import { shouldSkipKeyboardEvent } from "../utils/keyboardInputGuard";
import { useLibraryChangeReset } from "./useLibraryChangeReset";

export type { QuickInsertFlowState, QuickInsertError } from "../store/useQuickInsertStore";

export const RAPID_ID_NOT_FOUND_DEBOUNCE_MS = 1000;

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
  filePath: string | null;
  isFile: boolean;
  confirmedTokens: string[];
  previewItems: Array<{ token: string; previewText: string; isFile: boolean; filePath: string | null }>;
  multiPreviewText: string;
  cancel: () => void;
}

const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

const SEPARATOR_KEYS = ["+", ","];

const MAX_TOKEN_BUFFER_LEN = 64;

const NOT_FOUND_ERROR_KEY = "inputIndicator.notFound";

export function useQuickInsert(callbacks?: QuickInsertCallbacks): UseQuickInsertResult {
  const quickInsertState = useQuickInsertStore((s) => s.quickInsertState);
  const error = useQuickInsertStore((s) => s.error);
  const advisoryError = useQuickInsertStore((s) => s.advisoryError);
  const activateInputMode = useQuickInsertStore((s) => s.activateInputMode);
  const confirmedTokens = useQuickInsertStore((s) => s.confirmedTokens);

  const inputBuffer = useInputModeStore((s) => s.inputBuffer);
  const setInputMode = useInputModeStore((s) => s.setInputMode);
  const setInputBuffer = useInputModeStore((s) => s.setInputBuffer);
  const setIsLocateMode = useInputModeStore((s) => s.setIsLocateMode);

  const contents = useContentDataStore((s) => s.contents);
  const selectedLibraryId = useLibraryStore((s) => s.selectedLibraryId);
  const enqueueNotification = useNotificationStore((s) => s.enqueue);

  const contentIndex = useMemo(() => buildContentTokenIndex(contents), [contents]);

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const cancel = useCallback(() => {
    const store = useQuickInsertStore.getState();
    if (store.quickInsertState === "normal" || store.quickInsertState === "insert") {
      return;
    }
    setInputBuffer("");
    setIsLocateMode(false);
    setInputMode("normal");
    store.returnToNormal();
    callbacksRef.current?.onCancelled?.();
  }, [setInputBuffer, setIsLocateMode, setInputMode]);

  const commitInsert = useCallback(async () => {
    const store = useQuickInsertStore.getState();
    if (store.quickInsertState === "insert") {
      return;
    }

    const currentBuffer = useInputModeStore.getState().inputBuffer;
    const currentConfirmedTokens = useQuickInsertStore.getState().confirmedTokens;

    const tokens: string[] = [...currentConfirmedTokens];

    if (currentBuffer) {
      tokens.push(currentBuffer);
    }

    if (tokens.length === 0) {
      cancel();
      return;
    }

    const orderedContents: Content[] = [];
    for (const token of tokens) {
      const matched = findContentByToken(contentIndex, token);
      if (!matched) {
        store.setError({ key: "inputIndicator.notFound", params: { id: token } });
        callbacksRef.current?.onNotFound?.(token);
        return;
      }
      orderedContents.push(matched);
    }

    store.enterInsertState();
    setInputBuffer("");

    try {
      const result = await executeOrderedContentInsert(orderedContents);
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
  }, [cancel, contentIndex, setInputBuffer, enqueueNotification]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (shouldSkipKeyboardEvent(e)) {
        return;
      }

      const key = e.key;
      const latestInputMode = useInputModeStore.getState().inputMode;
      const store = useQuickInsertStore.getState();

      if (store.quickInsertState === "insert") {
        e.preventDefault();
        return;
      }

      if (SEPARATOR_KEYS.includes(key)) {
        if (store.quickInsertState !== "inputting" && store.quickInsertState !== "normal") {
          return;
        }

        if (
          store.quickInsertState === "normal" &&
          useInputModeStore.getState().inputBuffer === "" &&
          store.confirmedTokens.length === 0
        ) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();

        const currentBuf = useInputModeStore.getState().inputBuffer;
        if (currentBuf) {
          const matched = findContentByToken(contentIndex, currentBuf);
          if (!matched) {
            store.setError({ key: "inputIndicator.notFound", params: { id: currentBuf } });
            return;
          }
          useQuickInsertStore.getState().addConfirmedToken(currentBuf);
          setInputBuffer("");
          store.clearErrors();
        }
        return;
      }

      if (/^[a-zA-Z0-9_-]$/.test(key)) {
        if (e.ctrlKey || e.metaKey || e.altKey) {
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

        const shouldReplaceBuffer = store.error !== null;
        const currentBuf = useInputModeStore.getState().inputBuffer;
        const newBuffer = shouldReplaceBuffer ? key : currentBuf + key;
        if (newBuffer.length <= MAX_TOKEN_BUFFER_LEN) {
          setInputBuffer(newBuffer);
        }

        store.clearErrors();
        if (store.quickInsertState !== "inputting") {
          store.activateInputMode();
        }

        return;
      }

      if (ARROW_KEYS.includes(key)) {
        if (store.quickInsertState !== "normal") {
          e.preventDefault();
          stopGlobalKeydownDispatch(e);
        }
        return;
      }

      if (key === "Escape") {
        if (store.quickInsertState !== "normal") {
          e.preventDefault();
          playSound("/sounds/cancel-2.mp3");
          cancel();
          e.stopPropagation();
        }
        return;
      }

      if (key === "Backspace" && store.quickInsertState !== "normal") {
        e.preventDefault();
        const currentBuffer = useInputModeStore.getState().inputBuffer;
        const currentConfirmedTokens = useQuickInsertStore.getState().confirmedTokens;

        if (currentBuffer.length > 1) {
          setInputBuffer(currentBuffer.slice(0, -1));
          store.clearErrors();
        } else if (currentBuffer.length === 1 && currentConfirmedTokens.length === 0) {
          cancel();
        } else if (currentBuffer.length === 0 && currentConfirmedTokens.length > 0) {
          const lastConfirmed = currentConfirmedTokens[currentConfirmedTokens.length - 1];
          useQuickInsertStore.getState().removeLastConfirmedToken();
          setInputBuffer(lastConfirmed);
          store.clearErrors();
        } else if (currentBuffer.length === 1 && currentConfirmedTokens.length > 0) {
          setInputBuffer("");
          store.clearErrors();
        }
        return;
      }

      if (key === "Enter" && store.quickInsertState !== "normal") {
        e.preventDefault();
        void commitInsert();
      }
    },
    [setIsLocateMode, setInputMode, activateInputMode, setInputBuffer, cancel, commitInsert],
  );

  useGlobalKeydown(handleKeyDown, { priority: 60 });

  useEffect(() => {
    if (quickInsertState === "normal") {
      setInputBuffer("");
      const inputModeState = useInputModeStore.getState();
      if (inputModeState.isLocateMode) {
        setIsLocateMode(false);
      }
      if (inputModeState.inputMode === "locate") {
        setInputMode("normal");
      }
    }
  }, [quickInsertState, setInputBuffer, setIsLocateMode, setInputMode]);

  const handleLibraryChange = useCallback(() => {
    const store = useQuickInsertStore.getState();
    const inputModeState = useInputModeStore.getState();
    if (
      store.quickInsertState !== "normal" ||
      useInputModeStore.getState().inputBuffer.length > 0 ||
      inputModeState.inputMode === "locate"
    ) {
      cancel();
    }
  }, [cancel]);

  useLibraryChangeReset(selectedLibraryId, handleLibraryChange);

  const matchedContent = useMemo<Content | null>(() => {
    if (quickInsertState === "normal" || quickInsertState === "insert") {
      return null;
    }
    if (!inputBuffer) {
      return null;
    }
    return findContentByToken(contentIndex, inputBuffer);
  }, [quickInsertState, inputBuffer, contentIndex, contents]);

  const previewText = useMemo(() => getContentPreviewText(matchedContent), [matchedContent]);

  const isFile = isFileContent(matchedContent);
  const filePath = isFile ? (matchedContent?.file_path ?? null) : null;

  const autoAppendMultiTokenSpace = useAutoAppendMultiTokenSpace();
  const multiTokenSeparator = useMultiTokenSeparator();
  const multiTokenSentenceEnd = useMultiTokenSentenceEnd();

  const { previewItems, multiPreviewText } = useMemo(() => {
    const items: Array<{ token: string; previewText: string; isFile: boolean; filePath: string | null }> = [];
    const orderedContents: Content[] = [];

    for (const token of confirmedTokens) {
      const content = findContentByToken(contentIndex, token);
      if (content) {
        orderedContents.push(content);
        const isFileItem = isFileContent(content);
        items.push({
          token,
          previewText: getContentPreviewText(content),
          isFile: isFileItem,
          filePath: isFileItem ? (content.file_path ?? null) : null,
        });
      }
    }

    if (matchedContent) {
      orderedContents.push(matchedContent);
      items.push({ token: inputBuffer, previewText, isFile, filePath });
    }

    // ponytail: reuse the canonical insert-payload builder so the preview never drifts from
    // what actually gets inserted — text parts join per the separator group, files become placeholders.
    const multi =
      orderedContents.length > 1 ?
        buildOrderedContentInsertPayload(
          orderedContents,
          autoAppendMultiTokenSpace ? multiTokenSeparator : "",
          autoAppendMultiTokenSpace ? multiTokenSentenceEnd : "",
        ).text
      : previewText;

    return { previewItems: items, multiPreviewText: multi };
  }, [
    confirmedTokens,
    contentIndex,
    contents,
    matchedContent,
    previewText,
    isFile,
    filePath,
    inputBuffer,
    autoAppendMultiTokenSpace,
    multiTokenSeparator,
    multiTokenSentenceEnd,
  ]);

  const setAdvisoryError = useQuickInsertStore((s) => s.setAdvisoryError);

  // ponytail: inlined — single-use debounce, no need for a separate hook/options-object layer.
  // Reads store.getState().error at fire-time (not a stale closure) to skip if a confirmed error landed first.
  useEffect(() => {
    setAdvisoryError(null);
    if (quickInsertState !== "inputting" || !inputBuffer || matchedContent) return;
    const timer = setTimeout(() => {
      if (useQuickInsertStore.getState().error) return;
      setAdvisoryError({ key: NOT_FOUND_ERROR_KEY, params: { id: inputBuffer } });
    }, RAPID_ID_NOT_FOUND_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [quickInsertState, inputBuffer, matchedContent, setAdvisoryError]);

  return {
    quickInsertState,
    currentIdBuffer: inputBuffer,
    previewText,
    error: error ?? advisoryError,
    filePath,
    isFile,
    confirmedTokens,
    previewItems,
    multiPreviewText,
    cancel,
  };
}
