import React, { useCallback, useEffect, memo, useRef } from "react";
import { useModalStore } from "../../../store";
import { placeTextCursorAtEnd } from "./placeTextCursorAtEnd";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";
import { Tooltip } from "../../Tooltip";

interface TextareaWithExpandButtonProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  source: "create" | "edit";
  autoFocus?: boolean;
  truncationWarning?: string | null;
}

export const TextareaWithExpandButton = memo(
  ({
    value,
    onChange,
    placeholder,
    className,
    source,
    autoFocus = false,
    truncationWarning = null,
  }: TextareaWithExpandButtonProps) => {
    const { t } = useI18n();
    const openModal = useModalStore((s) => s.openModal);
    const longTextEditValue =
      useModalStore((s) => s.getModalParams("fullTextEditor")?.value as string | undefined) ?? "";
    const isFullTextEditorModalOpen = useModalStore((s) => s.isModalOpen("fullTextEditor"));

    const didOpenModalRef = useRef(false);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const shouldPlaceCursorAtEndRef = useRef(autoFocus);
    const longTextEditValueRef = useRef(longTextEditValue);

    useEffect(() => {
      if (isFullTextEditorModalOpen) {
        longTextEditValueRef.current = longTextEditValue;
      } else if (didOpenModalRef.current) {
        if (longTextEditValueRef.current !== value) {
          onChange(longTextEditValueRef.current);
        }
        didOpenModalRef.current = false;
      }
    }, [isFullTextEditorModalOpen, longTextEditValue, value, onChange]);

    const handleExpand = useCallback(() => {
      didOpenModalRef.current = true;
      openModal("fullTextEditor", { value, source, placeholder: placeholder ?? "Enter text content..." });
    }, [value, source, placeholder, openModal]);

    const tryPlaceCursorAtEnd = useCallback((element: HTMLTextAreaElement) => {
      if (!shouldPlaceCursorAtEndRef.current) return;
      placeTextCursorAtEnd(element);
      if (element.value.length > 0) {
        shouldPlaceCursorAtEndRef.current = false;
      }
    }, []);

    useEffect(() => {
      const element = textareaRef.current;
      if (!element || !shouldPlaceCursorAtEndRef.current || document.activeElement !== element) {
        return;
      }
      tryPlaceCursorAtEnd(element);
    }, [value, tryPlaceCursorAtEnd]);

    const handleFocus = useCallback(
      (event: React.FocusEvent<HTMLTextAreaElement>) => {
        tryPlaceCursorAtEnd(event.currentTarget);
      },
      [tryPlaceCursorAtEnd],
    );

    const defaultClassName =
      "w-full block resize-none overflow-y-auto bg-surface p-4 text-xs scrollbar-hide placeholder:text-foreground-variant perfect-flat";

    return (
      <div className="relative flex flex-col mb-4">
        <textarea
          id={source === "create" ? "desktop-e2e-create-content-text" : undefined}
          rows={7}
          ref={textareaRef}
          value={value}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
          onFocus={handleFocus}
          placeholder={placeholder}
          className={`${defaultClassName} ${className ?? "rounded-xl"}`}
          data-modal-autofocus={autoFocus ? true : undefined}
          autoFocus={autoFocus}
        />
        <Tooltip content={t("textarea.expandEditor")} placement="top" wrapperClassName="absolute top-4 right-4">
          <button
            type="button"
            onClick={handleExpand}
            className="rounded-full bg-foreground/40 p-1.5 text-background transition-colors duration-200 hover:bg-primary perfect-flat"
            aria-label={t("textarea.expandEditor")}
          >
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
          </button>
        </Tooltip>
        <div
          className={`flex justify-end bg-surface-variant p-4 text-xs ${truncationWarning ? "rounded-none" : "rounded-b-xl"} ${value.length > MAX_TEXT_LENGTH ? "text-destructive" : "text-foreground"}`}
        >
          {value.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
        </div>
        {truncationWarning && (
          <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{truncationWarning}</p>
        )}
      </div>
    );
  },
);
TextareaWithExpandButton.displayName = "TextareaWithExpandButton";
