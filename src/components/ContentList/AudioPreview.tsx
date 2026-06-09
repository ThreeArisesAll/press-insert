import React, { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import AudioPreviewDialog from "../modals/AudioPreviewDialog";
import { resolveImageSrc } from "../../utils/imageSrc";
import { smartTruncate } from "../../utils/textTruncation";
import { formatFileSize, getFileExtension } from "../../utils/filePreview";
import { CONTENT_PREVIEW_MAX_LENGTH } from "./constants";
import type { Content } from "../../types";

interface AudioPreviewProps {
  content: Content;
  isSelected: boolean;
  /** Override file path (used by FilePreviewRouter for file type content) */
  filePath?: string;
}

export const AudioPreview: React.FC<AudioPreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
  const { t } = useI18n();

  const noteTextClassName = `text-xs font-medium truncate min-w-0 ${
    isSelected ? "text-foreground" : "text-secondary"
  }`.trim();

  const noteTextPreview = useMemo(
    () =>
      smartTruncate(content.note_text || "", {
        maxLength: CONTENT_PREVIEW_MAX_LENGTH,
        maxLines: 1,
        atWordBoundary: true,
      }),
    [content.note_text],
  );

  const sourcePath = filePathProp || content.file_path || "";
  const fileName = sourcePath.split("/").pop() || sourcePath.split("\\").pop() || "";
  const extension = getFileExtension(sourcePath);
  const [fileSize, setFileSize] = useState<number | null>(null);

  useEffect(() => {
    if (!sourcePath) return;
    let cancelled = false;
    invoke<{ size: number }>("get_file_info", { input: { file_path: sourcePath } })
      .then((info) => {
        if (!cancelled) setFileSize(info.size);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sourcePath]);

  const audioSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveImageSrc(sourcePath);
  }, [sourcePath]);

  const [displayAudioSrc, setDisplayAudioSrc] = useState<string | null>(audioSrc);
  const [isItemAudioPreviewOpen, setIsItemAudioPreviewOpen] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");

  useEffect(() => {
    setDisplayAudioSrc(audioSrc);
  }, [audioSrc]);

  useEffect(() => {
    if (previewAudioSrc && previewAudioSrc !== (displayAudioSrc || "")) {
      setIsItemAudioPreviewOpen(false);
      setPreviewAudioSrc("");
    }
  }, [previewAudioSrc, displayAudioSrc]);

  const handleOpenAudioPreview = useCallback((e: React.MouseEvent, src: string | null) => {
    e.stopPropagation();
    if (!src) {
      return;
    }
    setPreviewAudioSrc(src);
    setIsItemAudioPreviewOpen(true);
  }, []);

  return (
    <>
      {displayAudioSrc ?
        <div className="flex items-center gap-3 h-full">
          <button
            type="button"
            onClick={(e) => handleOpenAudioPreview(e, displayAudioSrc)}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="group relative h-full aspect-square rounded-[8px] overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-500 to-black perfect-flat"
            aria-label={t("contentItem.clickToPreviewFile")}
          >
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
            <span
              data-testid="audio-thumbnail-play-icon"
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
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium truncate">{fileName}</p>
            <div className="flex items-center gap-2 text-xs text-foreground-variant">
              {extension && <span className="uppercase">{extension}</span>}
              {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
            </div>
            {noteTextPreview && (
              <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                {noteTextPreview}
              </p>
            )}
          </div>
        </div>
      : <div className="flex items-center gap-3 h-full">
          <DefaultThumbnail
            contentType={CONTENT_TYPE.FILE}
            className="h-full aspect-square rounded-[8px] flex-shrink-0"
            iconClassName="h-8 w-8"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium truncate">{fileName}</p>
            <div className="flex items-center gap-2 text-xs text-foreground-variant">
              {extension && <span className="uppercase">{extension}</span>}
              {fileSize !== null && <span>{formatFileSize(fileSize)}</span>}
            </div>
            {noteTextPreview && (
              <p className={noteTextClassName} style={{ lineHeight: "1.25rem" }}>
                {noteTextPreview}
              </p>
            )}
          </div>
        </div>
      }

      <AudioPreviewDialog
        isOpen={isItemAudioPreviewOpen}
        onOpenChange={(open) => {
          setIsItemAudioPreviewOpen(open);
          if (!open) {
            setPreviewAudioSrc("");
          }
        }}
        audioSrc={previewAudioSrc}
      />
    </>
  );
};
