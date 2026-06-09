import React from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { getPreviewCategory, getFileExtension } from "../../../utils/filePreview";
import { File as FileIcon } from "../../icons";
import type { Content } from "../../../types";

type ContentFileType = typeof CONTENT_TYPE.FILE;

type MediaPreviewTriggerProps = {
  contentType: ContentFileType;
  filePath: string;
  src: string;
  onOpenPreview: () => void;
  ariaLabel: string;
  imgAlt?: string;
  onMediaError?: () => void;
  testId?: string;
};

function PlayIconOverlay({ testId }: { testId?: string }) {
  return (
    <span
      data-testid={testId}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 group-hover:scale-105">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="currentColor"
          className="h-6 w-6 translate-x-px"
        >
          <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
        </svg>
      </span>
    </span>
  );
}

function AudioVinylDisc() {
  return (
    <>
      <span
        aria-hidden="true"
        className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.25)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.85)_70%,_rgba(0,0,0,0.95)_100%)]"
      />
      <span
        aria-hidden="true"
        className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-500/50 to-zinc-700/10"
      />
      <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
        <span className="h-3 w-3 rounded-full bg-zinc-100/90 ring-2 ring-zinc-900/90" />
      </span>
    </>
  );
}

export function MediaPreviewTrigger({
  contentType,
  filePath,
  src,
  onOpenPreview,
  ariaLabel,
  imgAlt,
  onMediaError,
  testId,
}: MediaPreviewTriggerProps): React.JSX.Element {
  void contentType;

  const category = getPreviewCategory(filePath);

  if (category === "image") {
    return (
      <button type="button" onClick={onOpenPreview} aria-label={ariaLabel} className="rounded-[6px] perfect-flat">
        <img
          src={src}
          alt={imgAlt ?? ariaLabel}
          className="max-h-24 max-w-96 object-contain rounded-[6px]"
          onError={onMediaError}
        />
      </button>
    );
  }

  if (category === "video") {
    return (
      <button
        type="button"
        onClick={onOpenPreview}
        aria-label={ariaLabel}
        className="group relative rounded-[6px] perfect-flat"
      >
        <video
          src={src}
          muted
          playsInline
          preload="metadata"
          className="max-h-24 max-w-96 object-contain rounded-[6px]"
          onError={onMediaError}
        />
        <PlayIconOverlay testId={testId} />
      </button>
    );
  }

  if (category === "audio") {
    return (
      <button
        type="button"
        onClick={onOpenPreview}
        aria-label={ariaLabel}
        className="group relative h-24 w-24 rounded-[6px] overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
      >
        <AudioVinylDisc />
        <PlayIconOverlay testId={testId} />
      </button>
    );
  }

  // generic file
  const extension = getFileExtension(filePath);
  return (
    <button
      type="button"
      onClick={onOpenPreview}
      aria-label={ariaLabel}
      className="group relative h-24 w-24 rounded-[6px] overflow-hidden flex-shrink-0 bg-surface-variant text-secondary perfect-flat"
    >
      <span className="absolute inset-0 flex items-center justify-center">
        <FileIcon className="h-8 w-8" />
      </span>
      {extension && (
        <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium uppercase text-white">
          {extension}
        </span>
      )}
    </button>
  );
}
