import React, { useCallback, useRef } from "react";
import { CONTENT_TYPE } from "../../../constants/contentType";
import { getPreviewCategory, getFileExtension } from "../../../utils/filePreview";
import { File as FileIcon } from "../../Icon";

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
    <span data-testid={testId} aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-colors duration-400 hover:text-primary">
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
        className="absolute inset-[10%] rounded-full border border-white/10 bg-[radial-gradient(circle,_rgba(255,255,255,0.15)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.75)75%,_rgba(0,0,0,0.95)_100%)]"
      />
      <span
        aria-hidden="true"
        className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-600/50 to-zinc-700/10"
      />
      <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
        <span className="h-3 w-3 rounded-full bg-zinc-100/90 ring-2 ring-zinc-900" />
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

  // Ref store for video elements so we can seek to a small offset once
  // metadata loads, revealing the first visible frame.
  // preload="metadata" alone does not fetch any video frame, so the <video>
  // element would otherwise render as a transparent/blank box.
  const videoRefs = useRef(new Map<string, HTMLVideoElement>());

  const handleVideoLoadedMetadata = useCallback((videoSrc: string) => {
    const videoEl = videoRefs.current.get(videoSrc);
    if (!videoEl || videoEl.currentTime > 0) {
      return;
    }
    try {
      videoEl.currentTime = 0.05;
    } catch {
      // Ignore seek failures for formats that don't allow it.
    }
  }, []);

  const category = getPreviewCategory(filePath);

  if (category === "image") {
    return (
      <button type="button" onClick={onOpenPreview} aria-label={ariaLabel} className="relative rounded-sm perfect-flat">
        <img
          src={src}
          alt={imgAlt ?? ariaLabel}
          className="group relative max-h-28 max-w-96 rounded-sm object-contain overflow-hidden flex-shrink-0 bg-background"
          onError={onMediaError}
        />
      </button>
    );
  }

  if (category === "video") {
    return (
      <button type="button" onClick={onOpenPreview} aria-label={ariaLabel} className="relative rounded-sm perfect-flat">
        <video
          ref={(element) => {
            if (!src) {
              return;
            }
            if (element) {
              videoRefs.current.set(src, element);
              return;
            }
            videoRefs.current.delete(src);
          }}
          src={src}
          muted
          playsInline
          preload="metadata"
          className="group relative max-h-28 max-w-96 rounded-sm object-contain overflow-hidden flex-shrink-0 bg-background"
          onLoadedMetadata={() => handleVideoLoadedMetadata(src)}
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
        className="group relative h-28 w-28 rounded-sm overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-600 to-black perfect-flat"
      >
        <AudioVinylDisc />
        <PlayIconOverlay testId={testId} />
      </button>
    );
  }

  const extension = getFileExtension(filePath);
  return (
    <button
      type="button"
      onClick={onOpenPreview}
      aria-label={ariaLabel}
      className="group relative h-28 w-28 rounded-sm overflow-hidden flex-shrink-0 bg-background text-secondary perfect-flat"
    >
      <span className="absolute inset-0 flex items-center justify-center">
        <FileIcon className="h-9 w-9" />
      </span>
      {extension && (
        <span className="absolute bottom-4 left-1/2 -translate-x-1/2 text-[10px] font-mono uppercase text-foreground">
          {extension}
        </span>
      )}
    </button>
  );
}
