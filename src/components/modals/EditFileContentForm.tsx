import React from "react";
import { EditMediaContentForm } from "./shared/EditMediaContentForm";
import { CONTENT_TYPE } from "../../constants/contentType";
import type { Content } from "../../types";

type EditFileContentFormProps = {
  content: Content;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  filePath: string;
  filePreviewUrl: string;
  onOpenPreview: (src: string) => void;
  onMediaError: () => void;
  onOpenFilePicker: () => void;
  onUploadClick?: () => void;
  noteValue: string;
  onNoteChange: (value: string) => void;
  notePlaceholder: string;
  uploadLabel: string;
  ariaLabel: string;
  changeFileLabel: string;
  error?: string;
};

export function EditFileContentForm({
  content,
  inputRef,
  onFileChange,
  filePath,
  filePreviewUrl,
  onOpenPreview,
  onMediaError,
  onOpenFilePicker,
  onUploadClick,
  noteValue,
  onNoteChange,
  notePlaceholder,
  uploadLabel,
  ariaLabel,
  changeFileLabel,
  error,
}: EditFileContentFormProps): React.JSX.Element {
  return (
    <EditMediaContentForm
      contentId={content.id}
      filePath={filePath}
      inputRef={inputRef}
      onFileChange={onFileChange}
      hasPreview={Boolean(filePreviewUrl)}
      previewSrc={filePreviewUrl}
      onOpenPreview={onOpenPreview}
      onMediaError={onMediaError}
      onOpenFilePicker={onOpenFilePicker}
      onUploadClick={onUploadClick}
      uploadLabel={uploadLabel}
      changeButtonAriaLabel={changeFileLabel}
      ariaLabel={ariaLabel}
      noteValue={noteValue}
      onNoteChange={onNoteChange}
      notePlaceholder={notePlaceholder}
      error={error}
    />
  );
}
