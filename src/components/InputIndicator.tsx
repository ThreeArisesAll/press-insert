import React, { useMemo, useRef, useEffect, Fragment } from "react";
import { useI18n } from "../i18n";
import { CONTENT_TYPE } from "../constants/contentType";
import type { Content } from "../types";
import type { LocateResult } from "../hooks/useQuickInsert";
import { findContentByRapidId } from "../utils/contentRapidId";

interface InputIndicatorProps {
  locateResult: LocateResult & { cancel?: () => void };
  contents: Content[];
  showAnimation?: boolean;
}

interface KeyHint {
  key: string;
  label: string;
}

function findMatchedContent(inputBuffer: string, contents: Content[]): Content | null {
  if (!inputBuffer) {
    return null;
  }

  const targetId = parseInt(inputBuffer, 10);

  if (isNaN(targetId)) {
    return null;
  }

  return findContentByRapidId(contents, targetId);
}

export const InputIndicator: React.FC<InputIndicatorProps> = ({ locateResult, contents, showAnimation = true }) => {
  const { t } = useI18n();
  const { state, inputBuffer, matchedContent, isInvalid, cancel } = locateResult;

  const actualMatchedContent = useMemo(() => {
    if (matchedContent) {
      return matchedContent;
    }
    if (state === "inputting" && inputBuffer) {
      return findMatchedContent(inputBuffer, contents);
    }
    return null;
  }, [matchedContent, state, inputBuffer, contents]);

  const contentType = actualMatchedContent?.content_type || null;
  const previewText =
    !actualMatchedContent ? null
    : contentType === CONTENT_TYPE.TEXT ? actualMatchedContent.text_value || ""
    : contentType === CONTENT_TYPE.URL ? actualMatchedContent.url_value || ""
    : "[File]";

  const previewRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const pre = previewRef.current;
    if (!pre) {
      return;
    }
    pre.scrollTop = pre.scrollHeight;
  }, [previewText]);

  const isVisible = state === "inputting" || state === "located" || state === "not-found";

  const isError = state === "not-found" || isInvalid;

  if (!isVisible || !inputBuffer) {
    return null;
  }

  const displayIndex = inputBuffer;

  const filePath = contentType === CONTENT_TYPE.FILE ? actualMatchedContent?.file_path : null;
  let fileLabel = "";
  if (contentType === CONTENT_TYPE.FILE) {
    fileLabel = t("inputIndicator.fileContent");
  }

  const keyHints: KeyHint[] = [
    { key: "Esc", label: t("inputIndicator.escCancel") },
    { key: "Backspace", label: t("inputIndicator.backspaceDelete") },
    { key: "Enter", label: t("inputIndicator.enterInsert") },
  ];

  return (
    <Fragment>
      <div
        className={`
          fixed inset-0 z-40 bg-black/80
          transition-opacity duration-200
          ${showAnimation ? "transition-safe" : ""}
        `}
        data-testid="input-indicator-backdrop"
        onClick={cancel}
        aria-hidden="true"
      />

      <div
        className={`
          fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50
          bg-background border-y py-4
          transition-all duration-200
          ${showAnimation ? "transition-safe" : ""}
          ${isError ? "border-destructive" : "border-secondary"}
        `}
        style={{ width: "max(100vw)" }}
        role="status"
        aria-live="polite"
        aria-label={`Input ID: ${displayIndex}`}
      >
        <div className="flex flex-col items-center gap-2">
          <div
            className={`
              flex flex-shrink-0 items-center justify-center rounded-xl p-4
              text-md text-background uppercase
              transition-all duration-200
              ${isError ? "bg-destructive" : "bg-secondary"}
            `}
          >
            {displayIndex}
          </div>

          <div className="text-center">
            <p className="text-sm font-semibold text-foreground">
              {isError ? t("inputIndicator.invalidId") : t("inputIndicator.title")}
            </p>
            <p className="mt-1 text-xs text-foreground-variant">
              {state === "inputting" ?
                t("inputIndicator.typingId")
              : state === "located" ?
                t("inputIndicator.located")
              : t("inputIndicator.notFound", { id: displayIndex })}
            </p>
          </div>
        </div>

        {previewText && !isError && (
          <div
            className={`
            mt-4 transition-all duration-200 transition-safe mx-4
          `}
          >
            <div className="rounded-xl bg-surface p-4">
              <p className="mb-2 text-xs uppercase font-semibold text-foreground">
                {t("inputIndicator.contentPreview")}
              </p>

              {contentType === CONTENT_TYPE.FILE ?
                <div className="space-y-2">
                  <p className="font-sans text-sm text-foreground-variant">{fileLabel}</p>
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
                  {previewText}
                </pre>
              }
            </div>
          </div>
        )}

        {isError && (
          <div
            className={`
            flex flex-col mt-4 mx-4 items-center justify-center bg-destructive/20 rounded-xl p-4 transition-all duration-200 transition-safe
          `}
          >
            <p className="text-sm font-semibold text-destructive">{t("inputIndicator.contentNotFound")}</p>
            <p className="mt-1 text-xs text-foreground">{t("inputIndicator.cancelOrContinue")}</p>
          </div>
        )}

        {!isError && (
          <div className="flex flex-wrap items-center justify-center bg-foreground/20 rounded-xl p-4 mt-4 mx-4 gap-1.5 text-xs text-foreground">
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
                <span>{hint.label}</span>
              </Fragment>
            ))}
          </div>
        )}
      </div>
    </Fragment>
  );
};

export default InputIndicator;
