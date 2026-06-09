import React from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { MediaContentField } from "./ContentMediaFields";
import { MediaPreviewTrigger } from "./MediaPreviewTrigger";
import { resolveImageSrc } from "../../../utils/imageSrc";

type EditMediaContentFormProps = {
  contentId: number;
  filePath: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  hasPreview: boolean;
  previewSrc: string;
  onOpenPreview: (src: string) => void;
  onMediaError: () => void;
  onOpenFilePicker: () => void;
  onUploadClick?: () => void;
  uploadLabel: string;
  changeButtonAriaLabel?: string;
  ariaLabel: string;
  imgAlt?: string;
  testId?: string;
  noteValue: string;
  onNoteChange: (value: string) => void;
  notePlaceholder: string;
  error?: string;
};

export function EditMediaContentForm({
  contentId,
  filePath,
  inputRef,
  onFileChange,
  hasPreview,
  previewSrc,
  onOpenPreview,
  onMediaError,
  onOpenFilePicker,
  onUploadClick,
  uploadLabel,
  changeButtonAriaLabel,
  ariaLabel,
  imgAlt,
  testId,
  noteValue,
  onNoteChange,
  notePlaceholder,
  error,
}: EditMediaContentFormProps): React.JSX.Element {
  const resolvedSrc = resolvePreviewSource(previewSrc);

  return (
    <MediaContentField
      key={`file-${contentId}`}
      inputId="file-upload-edit"
      inputRef={inputRef}
      accept="*"
      onFileChange={onFileChange}
      hasPreview={hasPreview}
      renderPreviewTrigger={() => (
        <MediaPreviewTrigger
          contentType={CONTENT_TYPE.FILE}
          filePath={filePath}
          src={resolvedSrc}
          onOpenPreview={() => onOpenPreview(resolvedSrc)}
          ariaLabel={ariaLabel}
          imgAlt={imgAlt}
          onMediaError={onMediaError}
          testId={testId}
        />
      )}
      onOpenFilePicker={onOpenFilePicker}
      onUploadClick={onUploadClick}
      uploadLabel={uploadLabel}
      changeButtonAriaLabel={changeButtonAriaLabel}
      noteValue={noteValue}
      onNoteChange={onNoteChange}
      notePlaceholder={notePlaceholder}
      autoFocusNoteInput
      error={error}
    />
  );
}

function resolvePreviewSource(path: string): string {
  if (!path) {
    return "";
  }
  return resolveImageSrc(path);
}
