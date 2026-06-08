import React from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { MediaContentField } from "./ContentMediaFields";
import { MediaPreviewTrigger } from "./MediaPreviewTrigger";
import { resolveImageSrc } from "../../../utils/imageSrc";

type MediaKind = typeof CONTENT_TYPE.IMAGE | typeof CONTENT_TYPE.VIDEO | typeof CONTENT_TYPE.AUDIO;

type EditMediaContentFormProps = {
  kind: MediaKind;
  contentId: number;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  hasPreview: boolean;
  previewSrc: string;
  onOpenPreview: (src: string) => void;
  onMediaError: () => void;
  onOpenFilePicker: () => void;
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

const ACCEPT_MAP: Record<MediaKind, string> = { image: "image/*", video: "video/*", audio: "audio/*" };

const INPUT_ID_MAP: Record<MediaKind, string> = {
  image: "image-upload-edit",
  video: "video-upload-edit",
  audio: "audio-upload-edit",
};

export function EditMediaContentForm({
  kind,
  contentId,
  inputRef,
  onFileChange,
  hasPreview,
  previewSrc,
  onOpenPreview,
  onMediaError,
  onOpenFilePicker,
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
      key={`${kind}-${contentId}`}
      inputId={INPUT_ID_MAP[kind]}
      inputRef={inputRef}
      accept={ACCEPT_MAP[kind]}
      onFileChange={onFileChange}
      hasPreview={hasPreview}
      renderPreviewTrigger={() => (
        <MediaPreviewTrigger
          contentType={kind}
          src={resolvedSrc}
          onOpenPreview={() => onOpenPreview(resolvedSrc)}
          ariaLabel={ariaLabel}
          imgAlt={imgAlt}
          onMediaError={kind === CONTENT_TYPE.IMAGE ? onMediaError : undefined}
          testId={testId}
        />
      )}
      onOpenFilePicker={onOpenFilePicker}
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
