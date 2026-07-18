import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import AudioPreviewDialog from "../modals/AudioPreviewDialog";
import { resolveMediaSrc } from "../../utils/mediaSrc";
import { FileInfoText } from "./FileInfoText";
import { useFileInfo } from "./useFileInfo";
import type { Content } from "../../types";

interface AudioPreviewProps {
  content: Content;
  isSelected: boolean;
  filePath?: string;
}

export const AudioPreview: React.FC<AudioPreviewProps> = ({ content, isSelected, filePath: filePathProp }) => {
  const { t } = useI18n();

  const sourcePath = filePathProp || content.file_path || "";
  const { fileName, extension, fileSize } = useFileInfo(sourcePath);

  const audioSrc = useMemo(() => {
    if (!sourcePath) return null;
    return resolveMediaSrc(sourcePath);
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
            className="group relative h-full aspect-square rounded-sm overflow-hidden flex-shrink-0 bg-gradient-to-br from-black via-neutral-600 to-black perfect-flat"
            aria-label={t("contentItem.clickToPreviewFile")}
          >
            <span
              aria-hidden="true"
              className="absolute inset-[10%] rounded-full border border-white/20 bg-[radial-gradient(circle,_rgba(255,255,255,0.15)_0%,_rgba(255,255,255,0.05)_15%,_rgba(0,0,0,0.75)75%,_rgba(0,0,0,0.95)_100%)]"
            />
            <span
              aria-hidden="true"
              className="absolute inset-[30%] rounded-full border border-white/20 bg-gradient-to-br from-zinc-600/60 to-zinc-700/20"
            />
            <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
              <span className="h-3 w-3 rounded-full bg-zinc-100/80 ring-2 ring-zinc-900" />
            </span>
            <span
              data-testid="audio-thumbnail-play-icon"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-colors duration-400 group-hover:text-primary">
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
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
          />
        </div>
      : <div className="flex items-center gap-3 h-full">
          <DefaultThumbnail
            contentType={CONTENT_TYPE.FILE}
            className="h-full aspect-square rounded-sm flex-shrink-0"
            iconClassName="h-8 w-8"
          />
          <FileInfoText
            fileName={fileName}
            extension={extension}
            fileSize={fileSize}
            noteText={content.note_text || ""}
            rapidAlias={content.rapid_alias}
            isSelected={isSelected}
          />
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
        systemFilePath={sourcePath}
      />
    </>
  );
};
