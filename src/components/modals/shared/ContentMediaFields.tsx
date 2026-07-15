import React from "react";
import { Upload } from "../../Icon";
import { useI18n } from "../../../i18n";
import { NoteInput } from "./NoteInput";

type MediaContentFieldProps = {
  inputRef: React.RefObject<HTMLInputElement | null>;
  accept: string;
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  hasPreview: boolean;
  renderPreviewTrigger: () => React.JSX.Element;
  onOpenFilePicker: () => void;
  uploadLabel: string;
  noteValue: string;
  onNoteChange: (value: string) => void;
  error?: string;
};

export function MediaContentField({
  inputRef,
  accept,
  onFileChange,
  hasPreview,
  renderPreviewTrigger,
  onOpenFilePicker,
  uploadLabel,
  noteValue,
  onNoteChange,
  error,
}: MediaContentFieldProps): React.JSX.Element {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <input ref={inputRef} type="file" accept={accept} onChange={onFileChange} className="hidden" />
      {hasPreview ?
        <div
          className={`flex flex-col items-center justify-center p-4 w-full bg-surface ${error ? "rounded-t-xl" : "rounded-xl"}`}
        >
          {renderPreviewTrigger()}
          <button
            type="button"
            onClick={onOpenFilePicker}
            className="text-xs mt-2 text-foreground-variant text-center hover:text-primary uppercase transition-colors duration-200 cursor-pointer"
          >
            {t("contentMedia.changeFile")}
          </button>
        </div>
      : <label
          onClick={onOpenFilePicker}
          className={`flex flex-col items-center justify-center p-4 w-full bg-surface ${error ? "rounded-t-xl" : "rounded-xl"}`}
        >
          <Upload className="w-10 h-10 text-foreground" />
          <span className="text-xs mt-2 text-foreground-variant text-center hover:text-primary uppercase transition-colors duration-200 cursor-pointer">
            {uploadLabel}
          </span>
        </label>
      }
      {error && <p className="-mt-4 text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{error}</p>}
      <NoteInput value={noteValue} onChange={onNoteChange} autoFocus blurOnEnter={false} />
    </div>
  );
}
