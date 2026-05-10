import React, { useCallback, useEffect, memo } from "react";
import { useModalStore, type LongTextEditSource } from "../../../store";
import { placeTextCursorAtEnd } from "./placeTextCursorAtEnd";
import { useI18n } from "../../../i18n";

// Memoized expand icon component
const ExpandIcon = memo(() => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-4 w-4"
  >
    <polyline points="15 3 21 3 21 9" />
    <polyline points="9 21 3 21 3 15" />
    <line x1="21" y1="3" x2="14" y2="10" />
    <line x1="3" y1="21" x2="10" y2="14" />
  </svg>
));
ExpandIcon.displayName = "ExpandIcon";

interface BaseExpandableInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  source: LongTextEditSource;
  inputType: "textarea" | "input";
  autoFocus?: boolean;
}

/**
 * Base expandable input component that handles both textarea and input types.
 * Consolidates shared logic to reduce code duplication.
 */
const ExpandableInput = memo<BaseExpandableInputProps>(
  ({ value, onChange, placeholder, className, source, inputType, autoFocus = false }) => {
    const { t } = useI18n();
    // Individual selectors - only re-renders when these specific values change
    // (following project pattern from useAppStore.ts to avoid TypeScript type issues with shallow)
    const openFullTextEditorModal = useModalStore((s) => s.openFullTextEditorModal);
    const longTextEditValue = useModalStore((s) => s.longTextEditValue);
    const isFullTextEditorModalOpen = useModalStore((s) => s.isFullTextEditorModalOpen);

    const didOpenModalRef = React.useRef(false);
    const inputRef = React.useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const shouldPlaceCursorAtEndRef = React.useRef(autoFocus);

    // When modal closes and we opened it, apply the edited value
    useEffect(() => {
      if (!isFullTextEditorModalOpen && didOpenModalRef.current) {
        if (longTextEditValue !== value) {
          onChange(longTextEditValue);
        }
        didOpenModalRef.current = false;
      }
    }, [isFullTextEditorModalOpen, longTextEditValue, value, onChange]);

    const handleExpand = useCallback(() => {
      didOpenModalRef.current = true;
      openFullTextEditorModal(value, source, placeholder);
    }, [value, source, placeholder, openFullTextEditorModal]);

    useEffect(() => {
      if (autoFocus) {
        shouldPlaceCursorAtEndRef.current = true;
      }
    }, [autoFocus]);

    useEffect(() => {
      const element = inputRef.current;
      if (
        !autoFocus ||
        !element ||
        !shouldPlaceCursorAtEndRef.current ||
        document.activeElement !== element
      ) {
        return;
      }

      placeTextCursorAtEnd(element);
      if (element.value.length > 0) {
        shouldPlaceCursorAtEndRef.current = false;
      }
    }, [autoFocus, value]);

    const handleFocus = useCallback(
      (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (!autoFocus || !shouldPlaceCursorAtEndRef.current) {
          return;
        }

        placeTextCursorAtEnd(event.currentTarget);
        if (event.currentTarget.value.length > 0) {
          shouldPlaceCursorAtEndRef.current = false;
        }
      },
      [autoFocus],
    );

    const defaultClassName =
      inputType === "textarea"
        ? "h-32 w-full resize-none overflow-y-auto rounded-xl bg-surface p-4 text-sm transition-colors duration-200 scrollbar-hide perfect-flat"
        : "w-full rounded-xl bg-surface p-4 text-sm transition-colors duration-200 perfect-flat";

    const buttonPositionClass =
      inputType === "textarea" ? "top-4 right-4" : "top-1/2 right-4 -translate-y-1/2";

    return (
      <div className="relative">
        {inputType === "textarea" ? (
          <textarea
            ref={inputRef as React.RefObject<HTMLTextAreaElement>}
            value={value}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
            onFocus={handleFocus}
            placeholder={placeholder}
            className={className ?? defaultClassName}
            data-modal-autofocus={autoFocus ? true : undefined}
            autoFocus={autoFocus}
          />
        ) : (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            type="text"
            value={value}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
            onFocus={handleFocus}
            placeholder={placeholder}
            className={className ?? defaultClassName}
            data-modal-autofocus={autoFocus ? true : undefined}
            autoFocus={autoFocus}
          />
        )}
        <button
          type="button"
          onClick={handleExpand}
          className={`absolute ${buttonPositionClass} rounded-sm bg-foreground/80 p-1.5 text-background transition-colors duration-200 hover:bg-primary hover:text-foreground perfect-flat`}
          aria-label={t("textarea.expandEditor")}
          title={t("textarea.expandEditor")}
        >
          <ExpandIcon />
        </button>
      </div>
    );
  },
);
ExpandableInput.displayName = "ExpandableInput";

// Export types for consumers
interface TextareaWithExpandButtonProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  source: LongTextEditSource;
  autoFocus?: boolean;
}

interface InputWithExpandButtonProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  source: LongTextEditSource;
  autoFocus?: boolean;
}

/**
 * Textarea with an expand button in the top-right corner for opening a larger editor.
 */
export const TextareaWithExpandButton = memo((props: TextareaWithExpandButtonProps) => (
  <ExpandableInput {...props} inputType="textarea" />
));
TextareaWithExpandButton.displayName = "TextareaWithExpandButton";

/**
 * Input with an expand button for opening a larger editor.
 */
export const InputWithExpandButton = memo((props: InputWithExpandButtonProps) => (
  <ExpandableInput {...props} inputType="input" />
));
InputWithExpandButton.displayName = "InputWithExpandButton";
