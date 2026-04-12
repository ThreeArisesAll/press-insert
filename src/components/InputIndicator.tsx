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

import React, { useMemo, Fragment } from 'react';
import type { Content } from '../types';
import type { LocateResult } from '../hooks/useQuickInsert';
import { findContentByDisplayId } from '../utils/contentDisplayId';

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

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Find matching content by input
 */
function findMatchedContent(
  inputBuffer: string,
  contents: Content[]
): Content | null {
  if (!inputBuffer) {
    return null;
  }

  const targetId = parseInt(inputBuffer, 10);

  if (isNaN(targetId)) {
    return null;
  }

  return findContentByDisplayId(contents, targetId);
}

/**
 * Truncate text
 */
function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength) + '...';
}

/**
 * Get content preview text
 */
function getContentPreview(content: Content, maxLength: number): string {
  if (content.content_type === 'text') {
    return truncateText(content.text_value || '', maxLength);
  }
  if (content.content_type === 'video') {
    return '[Video]';
  }
  if (content.content_type === 'audio') {
    return '[Audio]';
  }
  return '[Image]';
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
    if (state === 'inputting' && inputBuffer) {
      return findMatchedContent(inputBuffer, contents);
    }
    return null;
  }, [matchedContent, state, inputBuffer, contents]);

  // Whether to show indicator
  const isVisible = state === 'inputting' || state === 'located' || state === 'not-found';

  // Whether it's an error state
  const isError = state === 'not-found' || isInvalid;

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

  return (
    <Fragment>
      {/* Backdrop overlay */}
      <div
        className={`
          fixed inset-0 z-40 bg-black/80
          transition-opacity duration-200
          ${showAnimation ? 'transition-safe' : ''}
        `}
        data-testid="input-indicator-backdrop"
        onClick={cancel}
        aria-hidden="true"
      />

      {/* Main indicator card */}
      <div
        className={`
          fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50
          bg-background border-y py-6
          transition-all duration-200
          ${showAnimation ? 'transition-safe' : ''}
          ${isError ? 'border-destructive' : 'border-secondary'}
        `}
        style={{
          width: 'max(100vw)',
        }}
        role="status"
        aria-live="polite"
        aria-label={`Input ID: ${displayIndex}`}
      >
        {/* Title and input display */}
        <div className="flex flex-col items-center gap-2 mb-2">
          <div
            className={`
            flex-shrink-0 min-w-10 h-10 flex items-center justify-center rounded-lg text-lg font-bold
            px-2
            transition-all duration-200
            ${isError
                ? 'bg-destructive text-foreground'
                : 'bg-secondary text-foreground'
              }
          `}
          >
            {displayIndex}
          </div>

          <div className="text-center">
            <p className="text-sm font-medium text-foreground">
              {isError ? 'Invalid ID' : 'Quick Insert'}
            </p>
            <p className="text-xs text-foreground-variant">
              {state === 'inputting' ? 'TYPING CONTENT ID...' : state === 'located' ? 'LOCATED' : 'NOT FOUND'}
            </p>
          </div>
        </div>

        {/* Content preview */}
        {previewText && !isError && (
          <div
            className={`
            my-3 p-4 border-t border-b border-border/20
            transition-all duration-200 transition-safe
            text-center
          `}
          >
            {contentType === 'image' || contentType === 'video' || contentType === 'audio' ? (
              <div className="flex flex-col items-center px-4">
                <p className="text-sm text-foreground truncate max-w-full">
                  {contentType === 'video'
                    ? '[Video Content]'
                    : contentType === 'audio'
                      ? '[Audio Content]'
                      : '[Image Content]'}
                </p>
                {contentType === 'image' && actualMatchedContent?.image_path && (
                  <p className="text-xs text-foreground-variant truncate max-w-full max-h-[400px] overflow-hidden">
                    {actualMatchedContent.image_path}
                  </p>
                )}
                {contentType === 'video' && actualMatchedContent?.video_path && (
                  <p className="text-xs text-foreground-variant truncate max-w-full max-h-[400px] overflow-hidden">
                    {actualMatchedContent.video_path}
                  </p>
                )}
                {contentType === 'audio' && actualMatchedContent?.audio_path && (
                  <p className="text-xs text-foreground-variant truncate max-w-full max-h-[400px] overflow-hidden">
                    {actualMatchedContent.audio_path}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center px-4">
                <p className="text-sm text-foreground break-words max-w-full overflow-hidden line-clamp-8">
                  {previewText}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Error message */}
        {isError && (
          <div
            className={`
            my-3 p-4 border-t border-b border-border/20
            transition-all duration-200 transition-safe
            text-center
          `}
          >
            <p className="text-sm text-destructive">
              Cannot find content with ID {displayIndex}
            </p>
            <p className="text-xs text-foreground-variant mt-1">
              Press Escape to cancel, or continue typing
            </p>
          </div>
        )}

        {/* Hint information */}
        {!isError && (
          <div className="px-4 flex items-center justify-center gap-1 text-xs text-foreground-variant">
            <kbd
              className="px-1.5 py-0.5 bg-surface-variant rounded text-xs text-foreground font-semibold"
              style={{ fontFamily: 'monospace' }}
            >
              Esc
            </kbd>
            <span>CANCEL</span>
            <kbd
              className="px-1.5 py-0.5 bg-surface-variant rounded text-xs text-foreground font-semibold ml-2"
              style={{ fontFamily: 'monospace' }}
            >
              Enter
            </kbd>
            <span>CONFIRM</span>
          </div>
        )}
      </div>
    </Fragment>
  );
};

export default InputIndicator;
