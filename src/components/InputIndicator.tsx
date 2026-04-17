/**
 * ID Input Visual Feedback Component
 * Displays user input numbers and match status in Quick Insert mode
 *
 * Features:
 * - Display input numbers
 * - Show matched content preview
 * - Invalid ID error prompt
 * - Follows project style constraints (no box-shadow, no transform animation, 300ms transition)
 */

import React, { useMemo, Fragment } from "react";
import type { Content } from "../types";
import type { LocateResult } from "../hooks/useQuickInsert";
import { findContentByDisplayId } from "../utils/contentDisplayId";
import { getContentPreview } from "../utils/textTruncation";

// ============================================================================
// Type Definitions
// ============================================================================

interface InputIndicatorProps {
  /** Locate result state */
  locateResult: LocateResult & { cancel?: () => void };
  /** All content */
  contents: Content[];
  /** Maximum preview text length */
  maxPreviewLength?: number;
  /** Show animation */
  showAnimation?: boolean;
}

interface KeyHint {
  key: string;
  label: string;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Find matching content by input
 */
function findMatchedContent(inputBuffer: string, contents: Content[]): Content | null {
  if (!inputBuffer) {
    return null;
  }

  const targetId = parseInt(inputBuffer, 10);

  if (isNaN(targetId)) {
    return null;
  }

  return findContentByDisplayId(contents, targetId);
}

// ============================================================================
// Component Implementation
// ============================================================================

export const InputIndicator: React.FC<InputIndicatorProps> = ({
  locateResult,
  contents,
  maxPreviewLength = 50,
  showAnimation = true,
}) => {
  const { state, inputBuffer, matchedContent, isInvalid, cancel } = locateResult;

  // Calculate actual matched content
  const actualMatchedContent = useMemo(() => {
    if (matchedContent) {
      return matchedContent;
    }
    if (state === "inputting" && inputBuffer) {
      return findMatchedContent(inputBuffer, contents);
    }
    return null;
  }, [matchedContent, state, inputBuffer, contents]);

  // Whether to show indicator
  const isVisible = state === "inputting" || state === "located" || state === "not-found";

  // Whether it's an error state
  const isError = state === "not-found" || isInvalid;

  // Don't render if not visible
  if (!isVisible || !inputBuffer) {
    return null;
  }

  // Get display index
  const displayIndex = inputBuffer;

  // Get preview text
  const previewText = actualMatchedContent
    ? getContentPreview(actualMatchedContent, maxPreviewLength)
    : null;

  // Get content type
  const contentType = actualMatchedContent?.content_type || null;
  const mediaPath =
    contentType === "image"
      ? actualMatchedContent?.image_path
      : contentType === "video"
      ? actualMatchedContent?.video_path
      : contentType === "audio"
      ? actualMatchedContent?.audio_path
      : null;
  const mediaLabel =
    contentType === "video"
      ? "[Video Content]"
      : contentType === "audio"
      ? "[Audio Content]"
      : "[Image Content]";

  const keyHints: KeyHint[] = [
    { key: "Esc", label: "CANCEL" },
    { key: "Backspace", label: "DELETE" },
    { key: "Enter", label: "INSERT" },
  ];

  return (
    <Fragment>
      {/* Backdrop overlay */}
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

      {/* Main indicator card */}
      <div
        className={`
          fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50
          bg-background border-y py-4
          transition-all duration-200
          ${showAnimation ? "transition-safe" : ""}
          ${isError ? "border-destructive" : "border-secondary"}
        `}
        style={{
          width: "max(100vw)",
        }}
        role="status"
        aria-live="polite"
        aria-label={`Input ID: ${displayIndex}`}
      >
        {/* Title and input display */}
        <div className="flex flex-col items-center gap-2 mb-4">
          <div
            className={`
              flex-shrink-0 min-h-10 flex items-center justify-center rounded-lg p-4 mx-4
              text-md font-bold
              transition-all duration-200 text-foreground
              ${isError ? "bg-destructive" : "bg-secondary"}
            `}
          >
            {displayIndex}
          </div>

          <div className="text-center">
            <p className="text-sm text-foreground font-bold">
              {isError ? "Invalid ID" : "Quick Insert"}
            </p>
            <p className="text-xs text-foreground-variant">
              {state === "inputting"
                ? "TYPING CONTENT ID..."
                : state === "located"
                ? "LOCATED"
                : "NOT FOUND"}
            </p>
          </div>
        </div>

        {/* Content preview */}
        {previewText && !isError && (
          <div
            className={`
            my-4 p-4 border-y border-border/20
            transition-all duration-200 transition-safe
          `}
          >
            <div className="rounded-lg bg-surface p-4">
              <p className="mb-4 text-xs uppercase tracking-wider text-foreground-variant">
                Content Preview
              </p>

              {contentType === "image" || contentType === "video" || contentType === "audio" ? (
                <div className="space-y-2">
                  <p className="font-sans text-sm text-foreground">{mediaLabel}</p>
                  {mediaPath && (
                    <p className="scrollbar-hide max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm text-foreground-variant">
                      {mediaPath}
                    </p>
                  )}
                </div>
              ) : (
                <pre className="scrollbar-hide max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm text-foreground">
                  {previewText}
                </pre>
              )}
            </div>
          </div>
        )}

        {/* Error message */}
        {isError && (
          <div
            className={`
            p-4 border-y border-border/20
            transition-all duration-200 transition-safe bg-surface
            text-center
          `}
          >
            <p className="text-sm text-destructive font-bold">
              Display ID {displayIndex} not found
            </p>
            <p className="text-xs text-foreground-variant">
              Press Escape to cancel, or continue typing
            </p>
          </div>
        )}

        {/* Hint information */}
        {!isError && (
          <div className="px-4 flex flex-wrap items-center justify-center gap-1 text-xs text-foreground-variant">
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
};

export default InputIndicator;
