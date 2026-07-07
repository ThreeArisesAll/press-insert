import { useEffect, useCallback, useMemo, useRef } from "react";
import { useInputModeStore } from "../store/useInputModeStore";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { useNotificationStore } from "../store/useNotificationStore";
import { useQuickInsertStore, type QuickInsertFlowState, type QuickInsertError } from "../store/useQuickInsertStore";
import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getContentPlaceholder } from "../utils/contentType";
import { findContentByToken } from "../utils/contentRapidId";
import { buildOrderedContentInsertPayload, executeOrderedContentInsert } from "../utils/insertExecution";
import { useAutoAppendComboSpace } from "../store/useUiPreferencesStore";
import { playSound } from "../utils/sound";
import { stopGlobalKeydownDispatch, useGlobalKeydown } from "./useGlobalKeydown";
import { useContentRapidIdIndex } from "./useContentRapidIdIndex";
import { useKeyboardInputGuard } from "./useKeyboardInputGuard";
import { useLibraryChangeReset } from "./useLibraryChangeReset";
import { useRapidIdNotFoundDebounce, type IdInputError } from "./useRapidIdNotFoundDebounce";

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
  confirmedTokens: string[];
  previewItems: Array<{ token: string; previewText: string; isFile: boolean; filePath: string | null }>;
  multiPreviewText: string;
  cancel: () => void;
}

const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

const SEPARATOR_KEYS = ["+", ","];

/** Maximum buffer length for a single token (ID or alias). */
const MAX_TOKEN_BUFFER_LEN = 64;

export function useQuickInsert(callbacks?: QuickInsertCallbacks): UseQuickInsertResult {
  const quickInsertState = useQuickInsertStore((s) => s.quickInsertState);
  const isInserting = useQuickInsertStore((s) => s.isInserting);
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

  const shouldSkipKeyEvent = useKeyboardInputGuard();
  const contentIndex = useContentRapidIdIndex(contents);

  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const cancel = useCallback(() => {
    const store = useQuickInsertStore.getState();
    if (store.quickInsertState === "normal" || store.isInserting) {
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
    if (store.isInserting) {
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
      if (shouldSkipKeyEvent(e)) {
        return;
      }

      const key = e.key;
      const latestInputMode = useInputModeStore.getState().inputMode;
      const store = useQuickInsertStore.getState();

      if (store.isInserting) {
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
          if (store.error) store.setError(null);
          if (store.advisoryError) store.setAdvisoryError(null);
        }
        return;
      }

      if (/^[a-zA-Z0-9_-]$/.test(key)) {
        // Ctrl/Cmd/Alt + key combos are application shortcuts (select-all, new
        // content, swap, reload, etc.), not Quick Insert input. Skip to let
        // lower-priority handlers (useGlobalAppShortcuts) process them.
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

        if (store.error) {
          store.setError(null);
        }
        if (store.advisoryError) {
          store.setAdvisoryError(null);
        }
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
          if (store.error) {
            store.setError(null);
          }
          if (store.advisoryError) {
            store.setAdvisoryError(null);
          }
        } else if (currentBuffer.length === 1 && currentConfirmedTokens.length === 0) {
          cancel();
        } else if (currentBuffer.length === 0 && currentConfirmedTokens.length > 0) {
          const lastConfirmed = currentConfirmedTokens[currentConfirmedTokens.length - 1];
          useQuickInsertStore.getState().removeLastConfirmedToken();
          setInputBuffer(lastConfirmed);
          if (store.error) store.setError(null);
          if (store.advisoryError) store.setAdvisoryError(null);
        } else if (currentBuffer.length === 1 && currentConfirmedTokens.length > 0) {
          setInputBuffer("");
          if (store.error) store.setError(null);
          if (store.advisoryError) store.setAdvisoryError(null);
        }
        return;
      }

      if (key === "Enter" && store.quickInsertState !== "normal") {
        e.preventDefault();
        void commitInsert();
      }
    },
    [shouldSkipKeyEvent, setIsLocateMode, setInputMode, activateInputMode, setInputBuffer, cancel, commitInsert],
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

  const autoAppendComboSpace = useAutoAppendComboSpace();

  const { previewItems, multiPreviewText } = useMemo(() => {
    const items: Array<{ token: string; previewText: string; isFile: boolean; filePath: string | null }> = [];
    const orderedContents: Content[] = [];

    for (const token of confirmedTokens) {
      const content = findContentByToken(contentIndex, token);
      if (content) {
        orderedContents.push(content);
        const isFileItem = content.content_type === CONTENT_TYPE.FILE;
        const itemPreview =
          content.content_type === CONTENT_TYPE.TEXT ? content.text_value || ""
          : content.content_type === CONTENT_TYPE.URL ? content.url_value || ""
          : getContentPlaceholder(content.content_type);
        items.push({
          token,
          previewText: itemPreview,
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
    // what actually gets inserted — text parts join per Auto-Space, files become placeholders.
    const multi =
      orderedContents.length > 1 ?
        buildOrderedContentInsertPayload(orderedContents, autoAppendComboSpace).text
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
    autoAppendComboSpace,
  ]);

  const hasConfirmedError = useCallback(() => Boolean(useQuickInsertStore.getState().error), []);
  const setAdvisory = useCallback((e: IdInputError | null) => useQuickInsertStore.getState().setAdvisoryError(e), []);

  useRapidIdNotFoundDebounce({
    isActive: quickInsertState === "inputting",
    buffer: inputBuffer,
    hasMatch: Boolean(matchedContent),
    errorKey: "inputIndicator.notFound",
    hasConfirmedError,
    setAdvisoryError: setAdvisory,
  });

  return {
    quickInsertState,
    currentIdBuffer: inputBuffer,
    previewText,
    error: error ?? advisoryError,
    isInserting,
    filePath,
    isFile,
    confirmedTokens,
    previewItems,
    multiPreviewText,
    cancel,
  };
}
