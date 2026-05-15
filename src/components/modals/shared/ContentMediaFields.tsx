import React from "react";
import { Upload } from "../../icons";
import { InputWithExpandButton } from "./TextareaWithExpandButton";
import { useI18n } from "../../../i18n";

type ModalFieldSource = "create" | "edit";

type MediaContentFieldProps = {
  inputId: string;
  inputRef: React.RefObject<HTMLInputElement>;
  accept: string;
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  hasPreview: boolean;
  renderPreviewTrigger: () => React.JSX.Element;
  onOpenFilePicker: () => void;
  uploadLabel: string;
  changeButtonLabel?: string;
  changeButtonAriaLabel?: string;
  noteValue: string;
  onNoteChange: (value: string) => void;
  notePlaceholder: string;
  source: ModalFieldSource;
  autoFocusNoteInput?: boolean;
};

export function MediaContentField({
  inputId,
  inputRef,
  accept,
  onFileChange,
  hasPreview,
  renderPreviewTrigger,
  onOpenFilePicker,
  uploadLabel,
  changeButtonLabel: changeButtonLabelProp,
  changeButtonAriaLabel,
  noteValue,
  onNoteChange,
  notePlaceholder,
  source,
  autoFocusNoteInput = false,
}: MediaContentFieldProps): React.JSX.Element {
  const { t } = useI18n();
  const changeButtonLabel = changeButtonLabelProp ?? t("contentMedia.changeFile");
  return (
    <div className="space-y-4">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={onFileChange}
        className="hidden"
        id={inputId}
      />
      {hasPreview ? (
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
      ) : (
        <label
          htmlFor={inputId}
          className="flex flex-col items-center justify-center w-full h-40 rounded-xl bg-surface cursor-pointer"
        >
          <Upload className="w-10 h-10 text-foreground-variant" />
          <span className="mt-2 text-sm text-foreground-variant text-center hover:text-foreground transition-colors duration-200">
            {uploadLabel}
          </span>
        </label>
      )}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-sm text-foreground">{t("contentMedia.textNote")}</p>
          {noteValue.trim() ? (
            <button
              type="button"
              onClick={() => onNoteChange("")}
              className="text-xs text-foreground-variant transition-colors duration-200 hover:text-primary"
            >
              {t("contentMedia.remove")}
            </button>
          ) : null}
        </div>
        <InputWithExpandButton
          value={noteValue}
          onChange={onNoteChange}
          placeholder={notePlaceholder}
          source={source}
          autoFocus={autoFocusNoteInput}
          className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
        />
      </div>
    </div>
  );
}
