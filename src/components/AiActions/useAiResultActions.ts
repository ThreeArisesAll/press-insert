import { useCallback, useState } from "react";
import { useNotificationStore } from "../../store/useNotificationStore";
import { useLibraryStore } from "../../store";
import {
  ERROR_CODE_NO_LIBS,
  ERROR_CODE_INVALID_LIB,
  ERROR_CODE_RESULT_ACTION,
} from "./constants";
import type { AiMenuOption, AiActionsProps, PendingResultAction } from "./types";

interface UseAiResultActionsParams {
  streamResult: string;
  content: AiActionsProps["content"];
  activeMenuOption: AiMenuOption | null;
  pendingResultAction: PendingResultAction;
  setPendingResultAction: React.Dispatch<React.SetStateAction<PendingResultAction>>;
  setErrorState: React.Dispatch<React.SetStateAction<{ code: string; message: string } | null>>;
  setIsPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onApplyResult: AiActionsProps["onApplyResult"];
  onSaveAsNewContent: AiActionsProps["onSaveAsNewContent"];
  runAiTask: (option: AiMenuOption, options?: { bypassTriggerInterval?: boolean }) => Promise<void>;
}

export interface UseAiResultActionsReturn {
  showLibrarySelector: boolean;
  selectedSaveLibraryId: number | null;
  setSelectedSaveLibraryId: React.Dispatch<React.SetStateAction<number | null>>;
  handleApplyResult: () => Promise<void>;
  handleSaveAsNewContent: () => Promise<void>;
  handleRetry: () => Promise<void>;
  cancelLibrarySelector: () => void;
}

export function useAiResultActions({
  streamResult,
  content,
  activeMenuOption,
  pendingResultAction,
  setPendingResultAction,
  setErrorState,
  setIsPanelOpen,
  onApplyResult,
  onSaveAsNewContent,
  runAiTask,
}: UseAiResultActionsParams): UseAiResultActionsReturn {
  const enqueueNotification = useNotificationStore((state) => state.enqueue);
  const libraries = useLibraryStore((state) => state.libraries);
  const [showLibrarySelector, setShowLibrarySelector] = useState(false);
  const [selectedSaveLibraryId, setSelectedSaveLibraryId] = useState<number | null>(null);

  const cancelLibrarySelector = useCallback(() => {
    setShowLibrarySelector(false);
    setSelectedSaveLibraryId(null);
  }, []);

  const isSelectedLibraryValid = useCallback((): boolean => {
    if (!selectedSaveLibraryId) return false;
    return libraries.some((lib) => lib.id === selectedSaveLibraryId);
  }, [libraries, selectedSaveLibraryId]);

  const handleSaveAsNewContent = useCallback(async () => {
    if (!showLibrarySelector) {
      if (libraries.length === 0) {
        const message = "No libraries available. Please create a library first.";
        setErrorState({ code: ERROR_CODE_NO_LIBS, message });
        enqueueNotification({ message, type: "error" });
        return;
      }
      const defaultLibraryId =
        libraries.some((lib) => lib.id === content.library_id)
          ? content.library_id
          : (libraries[0]?.id ?? null);
      setSelectedSaveLibraryId(defaultLibraryId);
      setShowLibrarySelector(true);
      return;
    }

    const trimmedResult = streamResult.trim();
    if (!trimmedResult) return;

    if (!isSelectedLibraryValid()) {
      const message = "Selected library no longer exists. Please select another library.";
      setErrorState({ code: ERROR_CODE_INVALID_LIB, message });
      const firstValidLibrary = libraries[0]?.id ?? null;
      setSelectedSaveLibraryId(firstValidLibrary);
      return;
    }

    const targetLibraryId = selectedSaveLibraryId ?? content.library_id;

    if (!onSaveAsNewContent) {
      const message = "Save as new content is not available.";
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message });
      enqueueNotification({ message, type: "error" });
      return;
    }

    setErrorState(null);
    setPendingResultAction("save");
    try {
      await onSaveAsNewContent(trimmedResult, targetLibraryId);
      enqueueNotification({ message: "Content saved as a new item.", type: "info" });
      setIsPanelOpen(false);
      setShowLibrarySelector(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message: `Save as New Content failed: ${message}` });
      setShowLibrarySelector(false);
      enqueueNotification({ message, type: "error" });
    } finally {
      setPendingResultAction(null);
    }
  }, [
    content.library_id,
    enqueueNotification,
    isSelectedLibraryValid,
    libraries,
    onSaveAsNewContent,
    selectedSaveLibraryId,
    setErrorState,
    setIsPanelOpen,
    setPendingResultAction,
    showLibrarySelector,
    streamResult,
  ]);

  const handleApplyResult = useCallback(async () => {
    const trimmedResult = streamResult.trim();
    if (!trimmedResult || pendingResultAction !== null) return;

    setErrorState(null);
    setPendingResultAction("apply");
    try {
      await onApplyResult(content.id, trimmedResult);
      enqueueNotification({ message: "AI result applied.", type: "info" });
      setIsPanelOpen(false);
      setShowLibrarySelector(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorState({ code: ERROR_CODE_RESULT_ACTION, message: `Apply failed: ${message}` });
      enqueueNotification({ message, type: "error" });
    } finally {
      setPendingResultAction(null);
    }
  }, [
    content.id,
    enqueueNotification,
    onApplyResult,
    pendingResultAction,
    setErrorState,
    setIsPanelOpen,
    setPendingResultAction,
    streamResult,
  ]);

  const handleRetry = useCallback(async () => {
    if (!activeMenuOption) return;
    await runAiTask(activeMenuOption, { bypassTriggerInterval: true });
  }, [activeMenuOption, runAiTask]);

  return {
    showLibrarySelector,
    selectedSaveLibraryId,
    setSelectedSaveLibraryId,
    handleApplyResult,
    handleSaveAsNewContent,
    handleRetry,
    cancelLibrarySelector,
  };
}
