import { Fragment, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { ComboState } from "../store/useComboStore";

export interface ComboIndicatorProps {
  comboState: ComboState;
  selectedIds: number[];
  previewText: string;
  error: string | null;
  isInserting: boolean;
  imageCount: number;
  currentIdBuffer?: string;
  cancel?: () => void;
  showAnimation?: boolean;
}

interface KeyHint {
  key: string;
  label: string;
}

const DEFAULT_KEY_HINTS: KeyHint[] = [{ key: "Esc", label: "CANCEL" }];
const COMBO_INPUT_KEY_HINTS: KeyHint[] = [
  { key: "Esc", label: "CANCEL" },
  { key: "Backspace", label: "DELETE" },
  { key: "+", label: "ADD MORE" },
  { key: "Enter", label: "INSERT" },
];
const ASSEMBLE_KEY_HINTS: KeyHint[] = [
  { key: "Esc", label: "CANCEL" },
  { key: "+", label: "ADD MORE" },
  { key: "Enter", label: "INSERT" },
];

function getInvalidDisplayId(error: string | null): string {
  if (!error) {
    return "";
  }

  const match = error.match(/^Display ID (\d+) not found$/i);
  return match?.[1] ?? "";
}

function getDisplayIds(
  comboState: ComboState,
  selectedIds: number[],
  currentIdBuffer: string,
  invalidDisplayId: string
): string {
  const confirmedIds = selectedIds.join(" + ");
  const pendingId = currentIdBuffer || invalidDisplayId;

  if (pendingId) {
    return confirmedIds ? `${confirmedIds} + ${pendingId}` : pendingId;
  }

  if (comboState === "combo-input" && confirmedIds) {
    return `${confirmedIds} +`;
  }

  return confirmedIds;
}

function getStatusText(isError: boolean): string {
  return isError ? "Invalid ID" : "Combo Insert";
}

function getStatusSubtext(
  comboState: ComboState,
  isError: boolean,
  selectedCount: number,
  error: string | null
): string {
  if (isError) {
    if (error && error.toLowerCase().includes("not found")) {
      return "NOT FOUND";
    }
    return "ERROR";
  }

  switch (comboState) {
    case "combo-input":
      return `COMBO INSERT INPUT... (${selectedCount} ITEMS)`;
    case "assemble":
      return "READY TO INSERT";
    case "insert":
      return "INSERTING...";
    default:
      return "";
  }
}

function getKeyHints(comboState: ComboState): KeyHint[] {
  switch (comboState) {
    case "combo-input":
      return COMBO_INPUT_KEY_HINTS;
    case "assemble":
      return ASSEMBLE_KEY_HINTS;
    default:
      return DEFAULT_KEY_HINTS;
  }
}

export function ComboIndicator({
  comboState,
  selectedIds,
  previewText,
  error,
  isInserting,
  imageCount,
  currentIdBuffer = "",
  cancel,
  showAnimation = true,
}: ComboIndicatorProps): ReactElement | null {
  const previewRef = useRef<HTMLPreElement>(null);
  const backdropTransitionClass = showAnimation
    ? "transition-opacity duration-200 transition-safe"
    : "transition-none";
  const surfaceTransitionClass = showAnimation
    ? "transition-all duration-200 transition-safe"
    : "transition-none";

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
  const invalidDisplayId = getInvalidDisplayId(error);
  const displayIds = getDisplayIds(comboState, selectedIds, currentIdBuffer, invalidDisplayId);
  const canCancel = Boolean(cancel) && !isInserting && comboState !== "insert";
  const keyHints = canCancel ? getKeyHints(comboState) : [];
  const statusText = getStatusText(isError);
  const statusSubtext = getStatusSubtext(comboState, isError, selectedIds.length, error);
  const showPreview = (previewText || imageCount > 0) && !isError;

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
          bg-background border-y py-4
          ${surfaceTransitionClass}
          ${isError ? "border-destructive" : "border-secondary"}
        `}
        role="status"
        aria-live="polite"
        aria-label={`Combo Insert Mode: ${displayIds}`}
      >
        <div className="mb-4 flex flex-col items-center gap-2">
          <div
            className={`
              mx-4 flex min-h-10 flex-shrink-0 items-center justify-center rounded-lg p-4
              text-md font-bold text-foreground
              ${surfaceTransitionClass}
              ${isError ? "bg-destructive" : "bg-secondary"}
            `}
          >
            {displayIds || "Type a Display ID to start"}
          </div>

          <div className="text-center">
            <p className="text-sm font-bold text-foreground">{statusText}</p>
            <p className="text-xs text-foreground-variant">{statusSubtext}</p>
          </div>
        </div>

        {isError && (
          <div
            className={`
              border-y border-border/20 bg-surface p-4 text-center
              ${surfaceTransitionClass}
            `}
          >
            <p className="text-sm font-bold text-destructive">{error}</p>
            <p className="text-xs text-foreground-variant">
              Press Escape to cancel, or continue typing
            </p>
          </div>
        )}

        {showPreview && (
          <div
            className={`
              my-4 border-y border-border/20 p-4
              ${surfaceTransitionClass}
            `}
          >
            <div className="rounded-lg bg-surface p-4">
              <p className="mb-4 text-xs uppercase tracking-wider text-foreground-variant">
                Combined Preview
              </p>
              <pre
                ref={previewRef}
                className="scrollbar-hide max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm text-foreground"
              >
                {previewText || "No text content available"}
              </pre>

              {imageCount > 0 && (
                <div className="mt-4 border-t border-border/20 pt-4">
                  <p className="text-xs text-foreground-variant">
                    Includes {imageCount} media item(s)
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {!isError && keyHints.length > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-1 px-4 text-xs text-foreground-variant">
            {keyHints.map((hint, index) => (
              <Fragment key={`${hint.key}-${hint.label}`}>
                <kbd
                  className={`px-1.5 py-0.5 bg-surface-variant rounded text-xs text-foreground font-semibold ${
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
}

export default ComboIndicator;
