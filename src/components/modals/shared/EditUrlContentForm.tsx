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
  noteTruncationWarning: string | null;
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
  noteTruncationWarning,
  urlPlaceholder,
  fetchThumbnailLabel,
  thumbnailPreviewLabel,
  changeFileLabel,
  thumbnailError,
}: EditUrlContentFormProps): React.JSX.Element {
  const isUrlValid = isValidPublicHttpUrl(urlValue);
  const thumbnailSrc = resolveMediaSrc(thumbnailPath);

  return (
    <div className="space-y-4">
      <div className="relative flex flex-col">
        <textarea
          rows={5}
          value={urlValue}
          onChange={(e) => onUrlValueChange(e.target.value.replace(/\n/g, ""))}
          placeholder={urlPlaceholder}
          className={`block w-full p-4 bg-surface text-xs text-foreground placeholder:text-foreground-variant resize-none overflow-y-auto scrollbar-hide perfect-flat ${thumbnailError ? "rounded-t-xl" : "rounded-xl"}`}
        />
        <Tooltip content={fetchThumbnailLabel}>
          <button
            type="button"
            onClick={onFetchThumbnail}
            disabled={!isUrlValid || isFetchingThumbnail}
            className="absolute top-4 right-4 rounded-full bg-foreground/40 p-1.5 text-background transition-colors duration-200 hover:bg-primary disabled:opacity-40 disabled:cursor-not-allowed perfect-flat"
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
      {thumbnailError && (
        <p className="text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{thumbnailError}</p>
      )}
      {thumbnailPath && (
        <div className="flex flex-col items-center bg-surface p-4 rounded-xl space-y-2">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => onOpenImagePreview(thumbnailSrc)}
              aria-label={thumbnailPreviewLabel}
              className="rounded-sm perfect-flat"
            >
              <img
                src={thumbnailSrc}
                alt={thumbnailPreviewLabel}
                className="max-h-28 max-w-96 object-contain rounded-sm"
                onError={() => onThumbnailPathChange("")}
              />
            </button>
          </div>
          <button
            type="button"
            onClick={onThumbnailSelect}
            className="text-xs text-foreground hover:text-primary transition-colors duration-200"
          >
            {changeFileLabel}
          </button>
        </div>
      )}
      <NoteInput value={noteText} onChange={onNoteTextChange} warning={noteTruncationWarning} />
    </div>
  );
}
