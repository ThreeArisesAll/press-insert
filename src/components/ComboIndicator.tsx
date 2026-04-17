/**
 * Combo Insert Visual Feedback Component
 * Displays combo insert mode state with + connected IDs and real-time preview
 *
 * Features:
 * - Display combo insert mode title
 * - Show + connected content IDs (e.g., "1 + 57 + 152 + 309")
 * - Real-time assembled content preview
 * - Invalid ID error prompt
 * - Follows project style constraints (no box-shadow, no transform animation, 300ms transition)
 */

import React, { Fragment, useRef, useEffect } from "react";
import type { Content } from "../types";

// ============================================================================
// Type Definitions
// ============================================================================

export interface ComboIndicatorProps {
  /** Combo state */
  comboState: "normal" | "combo-input" | "assemble" | "insert";
  /** Selected content IDs */
  selectedIds: number[];
  /** Combo content items */
  comboItems: ComboItem[];
  /** Assembled preview text */
  previewText: string;
  /** Error message */
  error: string | null;
  /** Whether insert is executing */
  isInserting: boolean;
  /** Media item count (image/video) */
  imageCount: number;
  /** Current ID input buffer (digits being typed) */
  currentIdBuffer?: string;
  /** Cancel combo insert mode */
  cancel?: () => void;
  /** Show animation */
  showAnimation?: boolean;
}

export interface ComboItem {
  id: number;
  content: Content | null;
  isImage: boolean;
  preview: string;
}

// ============================================================================
// Helper Functions
// ============================================================================

interface KeyHint {
  key: string;
  label: string;
}

// ============================================================================
// Component Implementation
// ============================================================================

export const ComboIndicator: React.FC<ComboIndicatorProps> = ({
  comboState,
  selectedIds,
  previewText,
  error,
  imageCount,
  currentIdBuffer = "",
  cancel,
  showAnimation = true,
}) => {
  // Ref for auto-scroll to bottom when preview text changes
  const previewRef = useRef<HTMLPreElement>(null);

  // Auto-scroll to bottom when previewText changes (new items added)
  useEffect(() => {
    const pre = previewRef.current;
    if (!pre) return;
    pre.scrollTop = pre.scrollHeight;
  }, [previewText]);

  // Don't render if not in combo insert mode
  if (comboState === "normal") {
    return null;
  }

  // Build display string of selected IDs with + connection
  // Append current buffer if user is typing
  const confirmedPart = selectedIds.length > 0 ? selectedIds.join(" + ") : "";
  const bufferPart = currentIdBuffer || "";
  const hasPendingSeparator =
    comboState === "combo-input" && selectedIds.length > 0 && bufferPart.length === 0;
  const displayIds = confirmedPart
    ? bufferPart
      ? `${confirmedPart} + ${bufferPart}`
      : hasPendingSeparator
      ? `${confirmedPart} +`
      : confirmedPart
    : bufferPart;

  // Whether it's an error state
  const isError = error !== null;

  // Status text for display
  const getStatusText = () => {
    if (isError) return "Invalid ID";
    return "Combo Insert";
  };

  const getStatusSubtext = () => {
    if (isError) return "ERROR";
    if (comboState === "combo-input") return `COMBO INSERT INPUT... (${selectedIds.length} ITEMS)`;
    if (comboState === "assemble") return "READY TO INSERT";
    if (comboState === "insert") return "INSERTING...";
    return "";
  };

  const getKeyHints = (): KeyHint[] => {
    if (comboState === "combo-input") {
      return [
        { key: "Esc", label: "CANCEL" },
        { key: "Backspace", label: "DELETE" },
        { key: "+", label: "ADD MORE" },
        { key: "Enter", label: "INSERT" },
      ];
    }

    if (comboState === "assemble") {
      return [
        { key: "Esc", label: "CANCEL" },
        { key: "+", label: "ADD MORE" },
        { key: "Enter", label: "INSERT" },
      ];
    }

    if (comboState === "insert") {
      return [{ key: "Esc", label: "CANCEL" }];
    }

    return [{ key: "Esc", label: "CANCEL" }];
  };

  const keyHints = getKeyHints();

  return (
    <Fragment>
      {/* Backdrop overlay */}
      <div
        className={`
          fixed inset-0 z-40 bg-black/80
          transition-opacity duration-200
          ${showAnimation ? "transition-safe" : ""}
        `}
        data-testid="combo-indicator-backdrop"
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
        aria-label={`Combo Insert Mode: ${displayIds}`}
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
            {displayIds || "Type a Display ID to start"}
          </div>

          <div className="text-center">
            <p className="text-sm text-foreground font-bold">{getStatusText()}</p>
            <p className="text-xs text-foreground-variant">{getStatusSubtext()}</p>
          </div>
        </div>

        {/* Error message */}
        {isError && (
          <div
            className={`
              p-4 border-y border-border/20
              transition-all duration-200 transition-safe bg-surface
              text-center
            `}
          >
            <p className="text-sm text-destructive font-bold">{error}</p>
            <p className="text-xs text-foreground-variant">
              Press Escape to cancel, or continue typing
            </p>
          </div>
        )}

        {/* Combined preview */}
        {(previewText || imageCount > 0) && !isError && (
          <div
            className={`
              my-4 p-4 border-y border-border/20
              transition-all duration-200 transition-safe
            `}
          >
            <div className="bg-surface rounded-lg p-4">
              <p className="text-xs text-foreground-variant mb-4 uppercase tracking-wider">
                Combined Preview
              </p>
              <pre
                ref={previewRef}
                className="text-sm text-foreground whitespace-pre-wrap break-words font-sans max-h-40 overflow-y-auto scrollbar-hide"
              >
                {previewText || "No text content available"}
              </pre>

              {/* Media sequence hint */}
              {imageCount > 0 && (
                <div className="mt-4 pt-4 border-t border-border/20">
                  <p className="text-xs text-foreground-variant">
                    Includes {imageCount} media item(s)
                  </p>
                </div>
              )}
            </div>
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

export default ComboIndicator;
