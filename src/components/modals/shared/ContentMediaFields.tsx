import React from "react";
import { Upload } from "../../Icon";
import { useI18n } from "../../../i18n";
import { NoteInput } from "./NoteInput";

type MediaContentFieldProps = {
  inputId: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  accept: string;
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  hasPreview: boolean;
  renderPreviewTrigger: () => React.JSX.Element;
  onOpenFilePicker: () => void;
  onUploadClick?: () => void;
  uploadLabel: string;
  changeButtonLabel?: string;
  changeButtonAriaLabel?: string;
  noteValue: string;
  onNoteChange: (value: string) => void;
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
  autoFocusNoteInput = false,
  error,
}: MediaContentFieldProps): React.JSX.Element {
  const { t } = useI18n();
  const changeButtonLabel = changeButtonLabelProp ?? t("contentMedia.changeFile");
  return (
    <div className="space-y-4">
      <input ref={inputRef} type="file" accept={accept} onChange={onFileChange} className="hidden" id={inputId} />
      {hasPreview ?
        <div className="flex flex-col items-center justify-center p-4 w-full rounded-xl bg-surface">
          {renderPreviewTrigger()}
          <button
            type="button"
            onClick={onOpenFilePicker}
            aria-label={changeButtonAriaLabel}
            className="text-sm mt-2 text-foreground-variant text-center hover:text-primary uppercase transition-colors duration-200 cursor-pointer"
          >
            {changeButtonLabel}
          </button>
        </div>
      : <label
          {...(onUploadClick ? { onClick: onUploadClick } : { htmlFor: inputId })}
          className="flex flex-col items-center justify-center p-4 w-full rounded-xl bg-surface"
        >
          <Upload className="w-10 h-10 text-foreground" />
          <span className="text-sm mt-2 text-foreground-variant text-center hover:text-primary uppercase transition-colors duration-200 cursor-pointer">
            {uploadLabel}
          </span>
        </label>
      }
      {error && <p className="text-xs text-destructive bg-destructive/20 rounded-xl p-4">{error}</p>}
      <NoteInput value={noteValue} onChange={onNoteChange} autoFocus={autoFocusNoteInput} blurOnEnter={false} />
    </div>
  );
}
