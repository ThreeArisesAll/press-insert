import React, { useCallback, useEffect, memo } from "react";
import { useModalStore } from "../../../store";
import { placeTextCursorAtEnd } from "./placeTextCursorAtEnd";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";
import { Tooltip } from "../../Tooltip";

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

interface TextareaWithExpandButtonProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  source: "create" | "edit";
  autoFocus?: boolean;
}

export const TextareaWithExpandButton = memo(
  ({ value, onChange, placeholder, className, source, autoFocus = false }: TextareaWithExpandButtonProps) => {
    const { t } = useI18n();
    const openModal = useModalStore((s) => s.openModal);
    const longTextEditValue =
      useModalStore((s) => s.getModalParams("fullTextEditor")?.value as string | undefined) ?? "";
    const isFullTextEditorModalOpen = useModalStore((s) => s.isModalOpen("fullTextEditor"));

    const didOpenModalRef = React.useRef(false);
    const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
    const shouldPlaceCursorAtEndRef = React.useRef(autoFocus);
    const longTextEditValueRef = React.useRef(longTextEditValue);

    // Capture the saved value from store params while the modal is still open,
    // before closeModal deletes the params entry.
    useEffect(() => {
      if (isFullTextEditorModalOpen) {
        longTextEditValueRef.current = longTextEditValue;
      }
    }, [isFullTextEditorModalOpen, longTextEditValue]);

    useEffect(() => {
      if (!isFullTextEditorModalOpen && didOpenModalRef.current) {
        if (longTextEditValueRef.current !== value) {
          onChange(longTextEditValueRef.current);
        }
        didOpenModalRef.current = false;
      }
    }, [isFullTextEditorModalOpen, value, onChange]);

    const handleExpand = useCallback(() => {
      didOpenModalRef.current = true;
      openModal("fullTextEditor", { value, source, placeholder: placeholder ?? "Enter text content..." });
    }, [value, source, placeholder, openModal]);

    useEffect(() => {
      if (autoFocus) {
        shouldPlaceCursorAtEndRef.current = true;
      }
    }, [autoFocus]);

    useEffect(() => {
      const element = textareaRef.current;
      if (!autoFocus || !element || !shouldPlaceCursorAtEndRef.current || document.activeElement !== element) {
        return;
      }

      placeTextCursorAtEnd(element);
      if (element.value.length > 0) {
        shouldPlaceCursorAtEndRef.current = false;
      }
    }, [autoFocus, value]);

    const handleFocus = useCallback(
      (event: React.FocusEvent<HTMLTextAreaElement>) => {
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
      "h-40 w-full resize-none overflow-y-auto rounded-xl bg-surface p-4 text-sm transition-colors duration-200 scrollbar-hide placeholder:text-foreground-variant perfect-flat";

    return (
      <div className="relative">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
          onFocus={handleFocus}
          placeholder={placeholder}
          className={className ?? defaultClassName}
          data-modal-autofocus={autoFocus ? true : undefined}
          autoFocus={autoFocus}
          maxLength={MAX_TEXT_LENGTH}
        />
        <Tooltip content={t("textarea.expandEditor")}>
          <button
            type="button"
            onClick={handleExpand}
            className="absolute top-4 right-4 rounded-sm bg-foreground/80 p-1.5 text-background transition-colors duration-200 hover:bg-primary hover:text-foreground perfect-flat"
            aria-label={t("textarea.expandEditor")}
          >
            <ExpandIcon />
          </button>
        </Tooltip>
      </div>
    );
  },
);
TextareaWithExpandButton.displayName = "TextareaWithExpandButton";
