import React from "react";
import { Upload } from "../../Icon";
import { useI18n } from "../../../i18n";
import { MAX_TEXT_LENGTH } from "../../../constants/limits";

type MediaContentFieldProps = {
  inputId: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  accept: string;
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  hasPreview: boolean;
  renderPreviewTrigger: () => React.JSX.Element;
  onOpenFilePicker: () => void;
  /** Custom handler for the upload area click. When provided, replaces the
   *  default behaviour of triggering the hidden <input type="file"> via
   *  htmlFor. Used on desktop to open Tauri's native file dialog instead. */
  onUploadClick?: () => void;
  uploadLabel: string;
  changeButtonLabel?: string;
  changeButtonAriaLabel?: string;
  noteValue: string;
  onNoteChange: (value: string) => void;
  notePlaceholder: string;
  autoFocusNoteInput?: boolean;
  error?: string;
};

export function MediaContentField({
  inputId,
  inputRef,
  accept,
  onFileChange,
  hasPreview,
  renderPreviewTrigger,
  onOpenFilePicker,
  onUploadClick,
  uploadLabel,
  changeButtonLabel: changeButtonLabelProp,
  changeButtonAriaLabel,
  noteValue,
  onNoteChange,
  notePlaceholder,
  autoFocusNoteInput = false,
  error,
}: MediaContentFieldProps): React.JSX.Element {
  const { t } = useI18n();
  const changeButtonLabel = changeButtonLabelProp ?? t("contentMedia.changeFile");
  return (
    <div className="space-y-4">
      <input ref={inputRef} type="file" accept={accept} onChange={onFileChange} className="hidden" id={inputId} />
      {hasPreview ?
        <div className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface">
          {renderPreviewTrigger()}
          <button
            type="button"
            onClick={onOpenFilePicker}
            aria-label={changeButtonAriaLabel}
            className="text-sm mt-2 text-foreground-variant hover:text-foreground transition-colors duration-200"
          >
            {changeButtonLabel}
          </button>
        </div>
      : <label
          {...(onUploadClick ? { onClick: onUploadClick } : { htmlFor: inputId })}
          className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
        >
          <Upload className="w-10 h-10 text-foreground-variant" />
          <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
            {uploadLabel}
          </span>
        </label>
      }
      {error && <p className="text-sm text-destructive bg-destructive/10 dark:bg-red-950/30 rounded-lg p-3">{error}</p>}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-sm text-foreground">{t("contentMedia.textNote")}</p>
          {noteValue.trim() ?
            <button
              type="button"
              onClick={() => onNoteChange("")}
              className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
            >
              {t("contentMedia.remove")}
            </button>
          : null}
        </div>
        <input
          type="text"
          value={noteValue}
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder={notePlaceholder}
          autoFocus={autoFocusNoteInput}
          maxLength={MAX_TEXT_LENGTH}
          className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
        />
      </div>
    </div>
  );
}
