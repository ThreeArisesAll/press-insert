import React from "react";
import { Refresh } from "../../Icon";
import { NoteInput } from "./NoteInput";
import { Tooltip } from "../../Tooltip";
import { resolveMediaSrc } from "../../../utils/mediaSrc";
import { isValidPublicHttpUrl } from "../../../utils/urlValidation";

type EditUrlContentFormProps = {
  urlValue: string;
  onUrlValueChange: React.Dispatch<React.SetStateAction<string>>;
  thumbnailPath: string;
  onThumbnailPathChange: React.Dispatch<React.SetStateAction<string>>;
  isFetchingThumbnail: boolean;
  onFetchThumbnail: () => Promise<void>;
  onThumbnailSelect: () => Promise<void>;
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
  thumbnailError?: string;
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
  urlPlaceholder,
  fetchThumbnailLabel,
  thumbnailPreviewLabel,
  changeFileLabel,
  thumbnailError,
}: EditUrlContentFormProps): React.JSX.Element {
  const isUrlValid = isValidPublicHttpUrl(urlValue);

  return (
    <div className="space-y-4">
      <div className="relative">
        <input
          type="url"
          value={urlValue}
          onChange={(e) => onUrlValueChange(e.target.value)}
          placeholder={urlPlaceholder}
          className="w-full p-4 rounded-xl bg-surface text-sm text-foreground placeholder:text-foreground-variant perfect-flat"
        />
        <Tooltip content={fetchThumbnailLabel}>
          <button
            type="button"
            onClick={onFetchThumbnail}
            disabled={!isUrlValid || isFetchingThumbnail}
            className={
              isFetchingThumbnail ?
                "absolute top-1/2 -translate-y-1/2 right-3 rounded-full bg-foreground/40 p-1.5 text-background opacity-40 cursor-not-allowed perfect-flat"
              : "absolute top-1/2 -translate-y-1/2 right-3 rounded-full bg-foreground/40 p-1.5 text-background transition-colors duration-200 hover:bg-primary disabled:opacity-40 disabled:cursor-not-allowed perfect-flat"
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
      {thumbnailError && <p className="text-xs text-destructive bg-destructive/20 rounded-xl p-4">{thumbnailError}</p>}
      {thumbnailPath && (
        <div className="flex flex-col items-center bg-surface p-4 rounded-xl space-y-2">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => onOpenImagePreview(resolveMediaSrc(thumbnailPath))}
              aria-label={thumbnailPreviewLabel}
              className="rounded-sm perfect-flat"
            >
              <img
                src={resolveMediaSrc(thumbnailPath)}
                alt={thumbnailPreviewLabel}
                className="max-h-28 max-w-96 object-contain rounded-sm"
                onError={() => onThumbnailPathChange("")}
              />
            </button>
          </div>
          <button
            type="button"
            onClick={onThumbnailSelect}
            className="text-sm text-foreground hover:text-primary transition-colors duration-200"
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
