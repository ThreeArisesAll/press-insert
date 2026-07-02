import { Fragment, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { useI18n } from "../i18n";
import type { ComboError, ComboState } from "../store/useComboStore";

export interface ComboIndicatorProps {
  comboState: ComboState;
  selectedIds: number[];
  displayCount?: number;
  previewText: string;
  error: ComboError | null;
  isInserting: boolean;
  fileCount: number;
  currentIdBuffer?: string;
  cancel?: () => void;
  showAnimation?: boolean;
}

interface KeyHint {
  key: string;
  label: string;
}

const DEFAULT_KEY_HINTS: KeyHint[] = [{ key: "Esc", label: "combokey-cancel" }];
const COMBO_INPUT_KEY_HINTS: KeyHint[] = [
  { key: "Esc", label: "combokey-cancel" },
  { key: "Backspace", label: "combokey-delete" },
  { key: "+ / ,", label: "combokey-addmore" },
  { key: "Enter", label: "combokey-insert" },
];
const ASSEMBLE_KEY_HINTS: KeyHint[] = [
  { key: "Esc", label: "combokey-cancel" },
  { key: "+ / ,", label: "combokey-addmore" },
  { key: "Enter", label: "combokey-insert" },
];

function getRapidIds(comboState: ComboState, selectedIds: number[], currentIdBuffer: string): string {
  const confirmedIds = selectedIds.join(" + ");
  const pendingId = currentIdBuffer;

  if (pendingId) {
    return confirmedIds ? `${confirmedIds} + ${pendingId}` : pendingId;
  }

  if (comboState === "combo-input" && confirmedIds) {
    return `${confirmedIds} +`;
  }

  return confirmedIds;
}

function getStatusText(isError: boolean, t: (key: string, params?: Record<string, string | number>) => string): string {
  return isError ? t("comboIndicator.invalidId") : t("comboIndicator.title");
}

function getStatusSubtext(
  comboState: ComboState,
  isError: boolean,
  selectedCount: number,
  error: ComboError | null,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (isError && error) {
    return t(error.key, error.params);
  }

  switch (comboState) {
    case "combo-input":
      return t("comboIndicator.comboInsert", { count: selectedCount });
    case "assemble":
      return t("comboIndicator.readyToInsert");
    case "insert":
      return t("comboIndicator.inserting");
    default:
      return "";
  }
}

function resolveKeyHints(comboState: ComboState, t: (key: string) => string): KeyHint[] {
  switch (comboState) {
    case "combo-input":
      return COMBO_INPUT_KEY_HINTS;
    case "assemble":
      return ASSEMBLE_KEY_HINTS;
    default:
      return DEFAULT_KEY_HINTS;
  }
}

function resolveKeyHintLabel(label: string, t: (key: string) => string): string {
  switch (label) {
    case "combokey-cancel":
      return t("comboIndicator.escCancel");
    case "combokey-delete":
      return t("comboIndicator.backspaceDelete");
    case "combokey-addmore":
      return t("comboIndicator.addMore");
    case "combokey-insert":
      return t("comboIndicator.enterInsert");
    default:
      return label;
  }
}

export function ComboIndicator({
  comboState,
  selectedIds,
  displayCount = selectedIds.length,
  previewText,
  error,
  isInserting,
  fileCount,
  currentIdBuffer = "",
  cancel,
  showAnimation = true,
}: ComboIndicatorProps): ReactElement | null {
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
  }, [previewText]);

  if (comboState === "normal") {
    return null;
  }

  const isError = error !== null;
  const rapidIds = getRapidIds(comboState, selectedIds, currentIdBuffer);
  const canCancel = Boolean(cancel) && !isInserting && comboState !== "insert";
  const keyHints = canCancel ? resolveKeyHints(comboState, t) : [];
  const statusText = getStatusText(isError, t);
  const statusSubtext = getStatusSubtext(comboState, isError, displayCount, error, t);
  const showPreview = (previewText || fileCount > 0) && !isError;

  return (
    <Fragment>
      <div
        className={`
          fixed inset-0 z-40 bg-black/80
          ${backdropTransitionClass}
        `}
        data-testid="combo-indicator-backdrop"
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
        aria-label={`${t("comboIndicator.title")}: ${rapidIds}`}
      >
        <div className="flex flex-col items-center gap-2">
          <div
            className={`
              flex flex-shrink-0 items-center justify-center rounded-xl p-4
              text-md text-background uppercase
              ${surfaceTransitionClass}
              ${isError ? "bg-destructive" : "bg-secondary"}
            `}
          >
            {rapidIds || t("comboIndicator.title")}
          </div>

          <div className="text-center">
            <p className="text-sm font-semibold text-foreground">{statusText}</p>
            <p className="mt-1 text-xs text-foreground-variant">{statusSubtext}</p>
          </div>
        </div>

        {isError && (
          <div
            className={`
              flex flex-col mt-4 items-center justify-center bg-destructive/20 rounded-xl p-4
              ${surfaceTransitionClass}
            `}
          >
            <p className="text-sm font-semibold text-destructive">{t("inputIndicator.contentNotFound")}</p>
            <p className="mt-1 text-xs text-foreground">{t("comboIndicator.cancelOrContinue")}</p>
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
                {t("comboIndicator.contentPreview")}
              </p>
              <pre
                ref={previewRef}
                className="scrollbar-hide max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm text-foreground-variant"
              >
                {previewText}
              </pre>

              {fileCount > 0 && (
                <div className="mt-2 border-t border-border/20 pt-2">
                  <p className="text-xs text-foreground">
                    {t("comboIndicator.fileContentsIncluded", { count: fileCount })}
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
                <span>{resolveKeyHintLabel(hint.label, t)}</span>
              </Fragment>
            ))}
          </div>
        )}
      </div>
    </Fragment>
  );
}

export default ComboIndicator;
