/**
 * Combo Insert Preview Dialog Component
 * Displays selected content and assembled preview in combo insert mode
 *
 * Features:
 * - Display list of selected content
 * - Show assembled preview
 * - Confirm/Cancel buttons
 * - Mixed text/image sequence preview
 * - Follows project style constraints (no box-shadow, no transform animation, 300ms transition)
 */

import React, { useMemo, useCallback } from "react";
import type { ComboItem, ComboResult } from "../store/useComboStore";
import { useAppStore } from "../store/useAppStore";
import { joinComboTextParts } from "../utils/comboInsertText";
import { ModalButton } from "./modals/ModalTemplate";
import {
  MODAL_CLOSE_BUTTON_BASE_CLASS,
  MODAL_OVERLAY_BASE_CLASS,
  MODAL_SURFACE_BASE_CLASS,
} from "./modals/modalStyles";

// ============================================================================
// Type Definitions
// ============================================================================

interface ComboInsertPreviewDialogProps {
  /** Combo content item list */
  comboItems: ComboItem[];
  /** Combo result */
  comboResult: ComboResult | null;
  /** Is inserting */
  isInserting: boolean;
  /** Error message */
  error: string | null;
  /** Cancel combo */
  onCancel: () => void;
  /** Confirm insertion */
  onConfirm: () => void;
  /** Remove specified item */
  onRemoveItem?: (id: number) => void;
  /** Show animation */
  showAnimation?: boolean;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Truncate text
 */
function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength) + "...";
}

/**
 * Get content type icon
 */
function getContentTypeIcon(item: ComboItem): React.ReactNode {
  if (item.isImage) {
    if (item.content?.content_type === "audio") {
      return (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 18V6l10-2v12" />
          <circle cx="6" cy="18" r="2" strokeWidth={2} />
          <circle cx="16" cy="16" r="2" strokeWidth={2} />
        </svg>
      );
    }
    if (item.content?.content_type === "video") {
      return (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14"
          />
          <rect x="3" y="6" width="12" height="12" rx="2" ry="2" strokeWidth={2} />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M8 10l4 2-4 2v-4z"
          />
        </svg>
      );
    }
    return (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
        />
      </svg>
    );
  }

  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
      />
    </svg>
  );
}

// ============================================================================
// Component Implementation
// ============================================================================

export const ComboInsertPreviewDialog: React.FC<ComboInsertPreviewDialogProps> = ({
  comboItems,
  comboResult,
  isInserting,
  error,
  onCancel,
  onConfirm,
  onRemoveItem,
  showAnimation = true,
}) => {
  const autoAppendComboSpace = useAppStore((state) => state.autoAppendComboSpace);

  // Calculate statistics
  const stats = useMemo(() => {
    const total = comboItems.length;
    const textCount = comboItems.filter((item) => !item.isImage).length;
    const imageCount = comboItems.filter((item) => item.isImage).length;
    return { total, textCount, imageCount };
  }, [comboItems]);

  // Generate preview text
  const previewText = useMemo(() => {
    if (!comboResult) {
      const previewParts: string[] = [];
      const pendingTextParts: string[] = [];

      const flushTextParts = () => {
        if (pendingTextParts.length === 0) {
          return;
        }
        previewParts.push(
          joinComboTextParts(pendingTextParts, { autoAppendSpace: autoAppendComboSpace })
        );
        pendingTextParts.length = 0;
      };

      comboItems.forEach((item) => {
        if (item.isImage) {
          flushTextParts();
          previewParts.push(
            item.content?.content_type === "video"
              ? "[Video]"
              : item.content?.content_type === "audio"
              ? "[Audio]"
              : "[Image]"
          );
          return;
        }

        if (item.preview) {
          pendingTextParts.push(item.preview);
        }
      });

      flushTextParts();
      return previewParts.join("");
    }
    return comboResult.text;
  }, [comboItems, comboResult, autoAppendComboSpace]);

  // Handle confirm button click
  const handleConfirm = useCallback(() => {
    if (!isInserting && comboItems.length > 0) {
      onConfirm();
    }
  }, [isInserting, comboItems.length, onConfirm]);

  // Handle remove item
  const handleRemoveItem = useCallback(
    (id: number) => {
      onRemoveItem?.(id);
    },
    [onRemoveItem]
  );

  // If no selected items, don't display
  if (comboItems.length === 0) {
    return null;
  }

  return (
    <div
      className={`
        ${MODAL_OVERLAY_BASE_CLASS}
        flex items-center justify-center p-3
        transition-safe
      `}
      onClick={onCancel}
    >
      <div
        className={`
          ${MODAL_SURFACE_BASE_CLASS}
          w-full max-w-2xl max-h-[90vh] overflow-hidden
          flex flex-col
          transition-all duration-200
          ${showAnimation ? "transition-safe" : ""}
        `}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="combo-preview-title"
        aria-modal="true"
      >
        {/* Title bar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <div>
            <h2 id="combo-preview-title" className="text-lg font-semibold text-foreground">
              Combo Insert
            </h2>
            <p className="text-sm text-foreground-variant">
              Selected {stats.total} items
              {stats.imageCount > 0 && ` (${stats.imageCount} media items included)`}
            </p>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className={MODAL_CLOSE_BUTTON_BASE_CLASS}
            aria-label="Close"
          >
            <svg
              className="w-5 h-5 text-foreground"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Content area */}
        <div className="flex-1 overflow-y-auto scrollbar-hide p-6">
          {/* Selected content list */}
          <div className="mb-6">
            <h3 className="text-sm font-medium text-foreground-variant mb-3">Selected Content</h3>
            <div className="space-y-2">
              {comboItems.map((item) => (
                <div
                  key={item.id}
                  className={`
                    flex items-center gap-3 p-3 rounded-lg
                    transition-all duration-200 transition-safe
                    ${
                      item.isImage
                        ? "bg-destructive/10 border border-destructive/30"
                        : "bg-surface-variant"
                    }
                  `}
                >
                  {/* Serial number - displays actual content ID */}
                  <div className="flex-shrink-0 w-6 h-6 flex items-center justify-center rounded-md bg-secondary text-foreground text-xs font-bold">
                    {item.id}
                  </div>

                  {/* Content type icon */}
                  <div
                    className={`
                      flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-md
                      ${
                        item.isImage
                          ? "bg-destructive/20 text-destructive"
                          : "bg-surface text-foreground-variant"
                      }
                    `}
                  >
                    {getContentTypeIcon(item)}
                  </div>

                  {/* Content preview */}
                  <div className="flex-1 min-w-0">
                    {item.isImage ? (
                      <div>
                        <p className="text-sm text-destructive">
                          {item.content?.content_type === "video"
                            ? "[Video]"
                            : item.content?.content_type === "audio"
                            ? "[Audio]"
                            : "[Image]"}
                        </p>
                        {item.content?.content_type === "image" && item.content.image_path && (
                          <p className="text-xs text-foreground-variant truncate">
                            {item.content.image_path}
                          </p>
                        )}
                        {item.content?.content_type === "video" && item.content.video_path && (
                          <p className="text-xs text-foreground-variant truncate">
                            {item.content.video_path}
                          </p>
                        )}
                        {item.content?.content_type === "audio" && item.content.audio_path && (
                          <p className="text-xs text-foreground-variant truncate">
                            {item.content.audio_path}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-sm text-foreground truncate">
                        {truncateText(item.preview, 80)}
                      </p>
                    )}
                  </div>

                  {/* Remove button */}
                  {onRemoveItem && (
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.id)}
                      className="flex-shrink-0 p-1.5 rounded-md hover:bg-destructive/20 transition-all duration-200 transition-safe"
                      aria-label={`Remove item ${item.id}`}
                    >
                      <svg
                        className="w-4 h-4 text-destructive"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                        />
                      </svg>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Combo result preview */}
          <div>
            <h3 className="text-sm font-medium text-foreground-variant mb-3">
              Combo Result Preview
            </h3>
            <div className="bg-surface-variant rounded-lg p-3">
              {previewText ? (
                <pre className="text-sm text-foreground whitespace-pre-wrap break-words font-sans">
                  {previewText}
                </pre>
              ) : (
                <p className="text-sm text-foreground-variant italic">
                  No text content available for combining
                </p>
              )}

              {/* Image sequence hint */}
              {stats.imageCount > 0 && (
                <div className="mt-3 pt-3 border-t border-border">
                  <p className="text-sm text-foreground-variant">
                    Includes {stats.imageCount} media content item(s)
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Error prompt */}
          {error && (
            <div className="mt-4 p-3 bg-destructive/10 border border-destructive/30 rounded-lg">
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}
        </div>

        {/* Bottom buttons */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-border bg-surface">
          <ModalButton
            type="button"
            variant="surface"
            onClick={onCancel}
            disabled={isInserting}
            fullWidth={false}
          >
            Cancel
          </ModalButton>
          <ModalButton
            type="button"
            variant="secondary"
            onClick={handleConfirm}
            disabled={isInserting || comboItems.length === 0}
            fullWidth={false}
          >
            {isInserting ? "Inserting..." : "Confirm Insert"}
          </ModalButton>
        </div>
      </div>
    </div>
  );
};

export default ComboInsertPreviewDialog;
