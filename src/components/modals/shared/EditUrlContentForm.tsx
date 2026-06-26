import React, { useRef } from "react";
import { Refresh } from "../../Icon";
import { NoteInput } from "./NoteInput";
import { Tooltip } from "../../Tooltip";
import { resolveImageSrc } from "../../../utils/imageSrc";
import { isValidPublicHttpUrl } from "../../../utils/urlValidation";

type EditUrlContentFormProps = {
  urlValue: string;
  onUrlValueChange: React.Dispatch<React.SetStateAction<string>>;
  thumbnailPath: string;
  onThumbnailPathChange: React.Dispatch<React.SetStateAction<string>>;
  isFetchingThumbnail: boolean;
  onFetchThumbnail: () => Promise<void>;
  onThumbnailSelect: (e: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  onOpenImagePreview: (src: string) => void;
  noteText: string;
  onNoteTextChange: React.Dispatch<React.SetStateAction<string>>;
  showNoteTruncationWarning: boolean;
  noteTruncationWarning: string | null;
  urlLabel: string;
  urlPlaceholder: string;
  fetchThumbnailLabel: string;
  thumbnailPreviewLabel: string;
  changeFileLabel: string;
};

export function EditUrlContentForm({
  urlValue,
  onUrlValueChange,
  thumbnailPath,
  onThumbnailPathChange,
  isFetchingThumbnail,
  onFetchThumbnail,
  onThumbnailSelect,
  onOpenImagePreview,
  noteText,
  onNoteTextChange,
  showNoteTruncationWarning,
  noteTruncationWarning,
  urlLabel,
  urlPlaceholder,
  fetchThumbnailLabel,
  thumbnailPreviewLabel,
  changeFileLabel,
}: EditUrlContentFormProps): React.JSX.Element {
  const thumbnailInputRef = useRef<HTMLInputElement>(null);
  const isUrlValid = isValidPublicHttpUrl(urlValue);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm text-foreground">{urlLabel}</p>
        <div className="relative">
          <input
            type="url"
            value={urlValue}
            onChange={(e) => onUrlValueChange(e.target.value)}
            placeholder={urlPlaceholder}
            className="w-full p-4 pr-12 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
          />
          <Tooltip content={fetchThumbnailLabel}>
            <button
              type="button"
              onClick={onFetchThumbnail}
              disabled={!isUrlValid || isFetchingThumbnail}
              className={
                isFetchingThumbnail ?
                  "absolute top-1/2 -translate-y-1/2 right-3 rounded-sm bg-foreground/80 p-1.5 text-background opacity-40 cursor-not-allowed perfect-flat"
                : "absolute top-1/2 -translate-y-1/2 right-3 rounded-sm bg-foreground/80 p-1.5 text-background transition-colors duration-200 hover:bg-primary hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed perfect-flat"
              }
              aria-label={fetchThumbnailLabel}
            >
              <span
                style={
                  isFetchingThumbnail ?
                    { display: "block", animation: "pi-thumbnail-spin 1s linear infinite" }
                  : undefined
                }
              >
                <Refresh className="h-4 w-4" />
              </span>
            </button>
          </Tooltip>
        </div>
      </div>
      {thumbnailPath && (
        <div className="flex flex-col items-center">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => onOpenImagePreview(resolveImageSrc(thumbnailPath))}
              aria-label={thumbnailPreviewLabel}
              className="rounded-sm perfect-flat"
            >
              <img
                src={resolveImageSrc(thumbnailPath)}
                alt={thumbnailPreviewLabel}
                className="max-h-24 max-w-96 object-contain rounded-sm"
                onError={() => onThumbnailPathChange("")}
              />
            </button>
          </div>
          <input
            ref={thumbnailInputRef}
            type="file"
            accept="image/*"
            onChange={onThumbnailSelect}
            className="hidden"
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => thumbnailInputRef.current?.click()}
            className="text-sm mt-4 text-foreground-variant uppercase hover:text-primary transition-colors duration-200"
          >
            {changeFileLabel}
          </button>
        </div>
      )}
      <NoteInput
        value={noteText}
        onChange={onNoteTextChange}
        warning={showNoteTruncationWarning ? noteTruncationWarning : null}
      />
    </div>
  );
}
