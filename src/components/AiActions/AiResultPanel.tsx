import React from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n";
import { cancelAiTask } from "../../api";
import type { PendingResultAction } from "./types";
import { ERROR_CODE_RESULT_ACTION } from "./constants";

export interface AiResultPanelProps {
  panelRef: React.RefObject<HTMLDivElement | null>;
  panelContainerClassName: string;
  panelContainerStyle: React.CSSProperties;

  activeFunctionLabel: string;
  sourceText: string;
  streamResult: string;
  errorState: { code: string; message: string } | null;
  isStreaming: boolean;
  activeTaskId: string | null;
  pendingResultAction: PendingResultAction;

  showLibrarySelector: boolean;
  libraries: Array<{ id: number; name: string; library_type?: string }>;
  selectedSaveLibraryId: number | null;
  isSelectedLibraryValid: boolean;

  onClose: () => void;
  onRetry: () => void;
  onApplyResult: () => void;
  onSaveAsNewContent: () => void;
  onLibrarySelect: (id: number | null) => void;
  onCancelLibrarySelector: () => void;
}

export function AiResultPanel({
  panelRef,
  panelContainerClassName,
  panelContainerStyle,
  activeFunctionLabel,
  sourceText,
  streamResult,
  errorState,
  isStreaming,
  activeTaskId,
  pendingResultAction,
  showLibrarySelector,
  libraries,
  selectedSaveLibraryId,
  isSelectedLibraryValid,
  onClose,
  onRetry,
  onApplyResult,
  onSaveAsNewContent,
  onLibrarySelect,
  onCancelLibrarySelector,
}: AiResultPanelProps) {
  const { t } = useI18n();

  return createPortal(
    <div
      ref={panelRef}
      data-testid="content-item-ai-panel"
      className={panelContainerClassName}
      style={panelContainerStyle}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-foreground">{activeFunctionLabel}</p>
        </div>
        {isStreaming && activeTaskId && (
          <button
            type="button"
            className="rounded-sm bg-background px-2 py-1 text-xs font-semibold text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
            onClick={() => {
              void cancelAiTask(activeTaskId);
            }}
          >
            {t("aiActions.cancel")}
          </button>
        )}
      </div>

      <div className="space-y-2">
        <div className="rounded-xl border border-border/20 bg-background p-3">
          <p className="mb-2 text-xs text-foreground-variant">{t("aiActions.context")}</p>
          <p className="max-h-24 overflow-auto whitespace-pre-wrap text-xs text-foreground scrollbar-hide">
            {sourceText || "-"}
          </p>
        </div>

        <div className="rounded-xl border border-border/20 bg-background p-3">
          <p className="mb-2 text-xs text-foreground-variant">{t("aiActions.result")}</p>
          {isStreaming && streamResult.length === 0 ?
            <p className="text-xs text-foreground-variant">{t("aiActions.processing")}</p>
          : <p className="max-h-32 overflow-auto whitespace-pre-wrap text-xs text-foreground scrollbar-hide">
              {streamResult || "-"}
            </p>
          }
        </div>

        {errorState && (
          <div className="rounded-xl border border-border/20 bg-destructive/10 p-3 text-xs text-destructive">
            <p>{errorState.message}</p>
            {errorState.code !== ERROR_CODE_RESULT_ACTION && (
              <button
                type="button"
                className="mt-2 rounded-sm bg-destructive/20 px-2 py-1 text-xs text-foreground transition-colors duration-200 hover:bg-destructive/40 perfect-flat"
                onClick={() => {
                  void onRetry();
                }}
                disabled={isStreaming}
              >
                {t("common.retry")}
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            className="h-8 rounded-sm bg-background px-3 text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
            onClick={onClose}
          >
            {t("common.close")}
          </button>
          {showLibrarySelector ?
            <>
              <select
                className="h-8 cursor-pointer rounded-sm border border-border/20 bg-background px-2 text-xs text-foreground perfect-flat"
                value={selectedSaveLibraryId ?? ""}
                onChange={(e) => {
                  onLibrarySelect(e.target.value ? Number(e.target.value) : null);
                }}
              >
                <option value="">Select library...</option>
                {libraries.map((library) => (
                  <option key={library.id} value={library.id}>
                    {library.library_type === "clipboard" ? t("libraryManagementBar.clipboardName") : library.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`h-8 rounded-sm px-3 text-xs text-foreground transition-colors duration-200 perfect-flat ${
                  !isSelectedLibraryValid && selectedSaveLibraryId !== null ?
                    "cursor-not-allowed bg-destructive/20 text-destructive"
                  : "bg-primary hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40"
                }`}
                onClick={() => {
                  void onSaveAsNewContent();
                }}
                disabled={!selectedSaveLibraryId || pendingResultAction !== null || !isSelectedLibraryValid}
                title={
                  !isSelectedLibraryValid && selectedSaveLibraryId !== null ?
                    "Selected library no longer exists"
                  : undefined
                }
              >
                {pendingResultAction === "save" ? "Saving..." : "Confirm Save"}
              </button>
              <button
                type="button"
                className="h-8 rounded-sm bg-background px-2 text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat"
                onClick={onCancelLibrarySelector}
              >
                {t("common.cancel")}
              </button>
            </>
          : <>
              <button
                type="button"
                className="h-8 rounded-sm bg-background px-3 text-xs text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40 perfect-flat"
                onClick={() => {
                  void onSaveAsNewContent();
                }}
                disabled={!streamResult.trim() || pendingResultAction !== null}
              >
                {pendingResultAction === "save" ? "Saving..." : "Save as New Content"}
              </button>
              <button
                type="button"
                className="h-8 rounded-sm bg-background px-3 text-xs text-foreground transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40 perfect-flat"
                onClick={() => {
                  void onApplyResult();
                }}
                disabled={!streamResult.trim() || pendingResultAction !== null}
              >
                {pendingResultAction === "apply" ? t("aiActions.applying") : "Apply"}
              </button>
            </>
          }
        </div>
      </div>
    </div>,
    document.body,
  );
}

AiResultPanel.displayName = "AiResultPanel";
