import { Fragment, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { useI18n } from "../i18n";
import type { QuickInsertFlowState, QuickInsertError } from "../hooks/useQuickInsert";

export interface InputIndicatorProps {
  quickInsertState: QuickInsertFlowState;
  currentIdBuffer: string;
  previewText: string;
  error: QuickInsertError | null;
  filePath: string | null;
  isFile: boolean;
  confirmedTokens?: string[];
  previewItems?: Array<{ token: string; previewText: string; isFile: boolean; filePath: string | null }>;
  multiPreviewText?: string;
  cancel?: () => void;
  showAnimation?: boolean;
}

interface KeyHint {
  key: string;
  label: string;
}

/** A token is a Rapid Alias (not a Rapid ID) if it contains at least one letter. */
function isAliasToken(token: string): boolean {
  return /[a-z]/i.test(token);
}

const DEFAULT_KEY_HINTS: KeyHint[] = [{ key: "Esc", label: "inputIndicator.escCancel" }];
const INPUT_KEY_HINTS: KeyHint[] = [
  { key: "Esc", label: "inputIndicator.escCancel" },
  { key: "Backspace", label: "inputIndicator.backspaceDelete" },
  { key: "+ / ,", label: "inputIndicator.addMore" },
  { key: "Enter", label: "inputIndicator.enterInsert" },
];

function resolveKeyHints(quickInsertState: QuickInsertFlowState): KeyHint[] {
  switch (quickInsertState) {
    case "inputting":
      return INPUT_KEY_HINTS;
    default:
      return DEFAULT_KEY_HINTS;
  }
}

function getStatusText(
  isError: boolean,
  error: QuickInsertError | null,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (!isError) return t("inputIndicator.title");
  if (error?.key === "inputIndicator.notFound" && error.params?.id && isAliasToken(String(error.params.id))) {
    return t("inputIndicator.invalidAlias");
  }
  return t("inputIndicator.invalidId");
}

function getStatusSubtext(
  quickInsertState: QuickInsertFlowState,
  isError: boolean,
  error: QuickInsertError | null,
  currentIdBuffer: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (isError && error) {
    if (error.key === "inputIndicator.notFound" && error.params?.id && isAliasToken(String(error.params.id))) {
      return t("inputIndicator.aliasNotFound", error.params);
    }
    return t(error.key, error.params);
  }

  switch (quickInsertState) {
    case "inputting":
      return isAliasToken(currentIdBuffer) ? t("inputIndicator.typingAlias") : t("inputIndicator.typingId");
    case "insert":
      return t("inputIndicator.inserting");
    default:
      return "";
  }
}

function getTokensDisplay(confirmedTokens: string[], currentIdBuffer: string): string {
  const confirmedStr = confirmedTokens.join(" + ");

  if (currentIdBuffer) {
    return confirmedStr ? `${confirmedStr} + ${currentIdBuffer}` : currentIdBuffer;
  }

  if (confirmedTokens.length > 0) {
    return `${confirmedStr} +`;
  }

  return confirmedStr;
}

function renderTokenBadge(confirmedTokens: string[], currentIdBuffer: string, fallback: string): ReactElement | string {
  const allTokens = [...confirmedTokens];
  if (currentIdBuffer) allTokens.push(currentIdBuffer);

  if (allTokens.length === 0) return fallback;

  const trailingPlus = !currentIdBuffer && confirmedTokens.length > 0;

  return (
    <>
      {allTokens.map((token, i) => (
        <Fragment key={i}>
          {i > 0 && " + "}
          <span>{token}</span>
        </Fragment>
      ))}
      {trailingPlus && " +"}
    </>
  );
}

export function InputIndicator({
  quickInsertState,
  currentIdBuffer,
  previewText,
  error,
  filePath,
  isFile,
  confirmedTokens = [],
  previewItems = [],
  multiPreviewText = previewText,
  cancel,
  showAnimation = true,
}: InputIndicatorProps): ReactElement | null {
  const { t } = useI18n();
  const previewRef = useRef<HTMLPreElement>(null);
  const backdropTransitionClass = showAnimation ? "transition-opacity duration-200 transition-safe" : "transition-none";
  const surfaceTransitionClass = showAnimation ? "transition-all duration-200 transition-safe" : "transition-none";

  useEffect(() => {
    const pre = previewRef.current;
    if (!pre) {
      return;
    }
    pre.scrollTop = pre.scrollHeight;
  }, [previewText, previewItems]);

  if (quickInsertState === "normal") {
    return null;
  }

  const isError = error !== null;
  const canCancel = Boolean(cancel) && quickInsertState !== "insert";
  const keyHints = canCancel ? resolveKeyHints(quickInsertState) : [];
  const statusText = getStatusText(isError, error, t);
  const statusSubtext = getStatusSubtext(quickInsertState, isError, error, currentIdBuffer, t);

  const tokensDisplay = getTokensDisplay(confirmedTokens, currentIdBuffer);
  const hasMultipleTokens = confirmedTokens.length > 0;

  const fileCount = previewItems.filter((item) => item.isFile).length;

  const showPreview = (multiPreviewText || (isFile && filePath) || fileCount > 0) && !isError;
  const displayIndex = tokensDisplay || t("inputIndicator.title");

  return (
    <Fragment>
      <div
        className={`
          fixed inset-0 z-40 bg-black/80
          ${backdropTransitionClass}
        `}
        data-testid="input-indicator-backdrop"
        onClick={canCancel ? cancel : undefined}
        aria-hidden="true"
      />

      <div
        className={`
          fixed top-1/2 left-1/2 z-50 w-screen -translate-x-1/2 -translate-y-1/2
          bg-background border-y p-4
          ${surfaceTransitionClass}
          ${isError ? "border-destructive" : "border-secondary"}
        `}
        role="status"
        aria-live="polite"
        aria-label={`${t("inputIndicator.title")}: ${displayIndex}`}
      >
        <div className="flex flex-col items-center gap-2">
          <div
            className={`
              flex flex-shrink-0 items-center justify-center rounded-xl p-4
              text-md text-background
              ${surfaceTransitionClass}
              ${isError ? "bg-destructive" : "bg-secondary"}
            `}
          >
            {renderTokenBadge(confirmedTokens, currentIdBuffer, t("inputIndicator.title"))}
          </div>

          <div className="text-center">
            <p className="text-sm font-semibold text-foreground">{statusText}</p>
          </div>
        </div>

        {isError && (
          <div
            className={`
              flex flex-col mt-4 items-center justify-center bg-destructive/20 rounded-xl p-4
              ${surfaceTransitionClass}
            `}
          >
            <p className="text-sm font-semibold text-destructive">{statusSubtext}</p>
            <p className="mt-1 text-xs text-foreground">{t("inputIndicator.cancelOrContinue")}</p>
          </div>
        )}

        {showPreview && (
          <div
            className={`
              mt-4
              ${surfaceTransitionClass}
            `}
          >
            <div className="rounded-xl bg-surface p-4">
              <p className="mb-2 text-xs uppercase font-semibold text-foreground">
                {t("inputIndicator.contentPreview")}
              </p>

              {fileCount > 0 && !hasMultipleTokens && isFile ?
                <div className="space-y-2">
                  <p className="text-sm text-foreground-variant">{t("inputIndicator.fileContent")}</p>
                  {filePath && (
                    <p className="pt-2 scrollbar-hide max-h-40 overflow-y-auto whitespace-pre-wrap break-words border-t border-border/20 font-sans text-xs text-foreground">
                      {filePath}
                    </p>
                  )}
                </div>
              : <pre
                  ref={previewRef}
                  className="scrollbar-hide max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm text-foreground-variant"
                >
                  {multiPreviewText}
                </pre>
              }

              {fileCount > 0 && (
                <div className="mt-2 border-t border-border/20 pt-2">
                  <p className="text-xs text-foreground">
                    {t("inputIndicator.fileContentsIncluded", { count: fileCount })}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {!isError && keyHints.length > 0 && (
          <div className="flex flex-wrap items-center justify-center bg-foreground/20 rounded-xl p-4 mt-4 gap-1.5 text-xs text-foreground">
            {keyHints.map((hint, index) => (
              <Fragment key={`${hint.key}-${hint.label}`}>
                <kbd
                  className={`px-2 py-1 bg-foreground/60 rounded-[6px] text-xs text-background font-semibold ${
                    index > 0 ? "ml-2" : ""
                  }`}
                  style={{ fontFamily: "monospace" }}
                >
                  {hint.key}
                </kbd>
                <span>{t(hint.label)}</span>
              </Fragment>
            ))}
          </div>
        )}
      </div>
    </Fragment>
  );
}

export default InputIndicator;
