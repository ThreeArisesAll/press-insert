import React, { useCallback, useState } from "react";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { DefaultThumbnail } from "../DefaultThumbnail";
import FilePreviewDialog from "../modals/FilePreviewDialog";
import { FileInfoText } from "./FileInfoText";
import { useFileInfo } from "./useFileInfo";
import type { Content } from "../../types";

interface GenericFilePreviewProps {
  content: Content;
  isSelected: boolean;
}

export const GenericFilePreview: React.FC<GenericFilePreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();

  const filePath = content.file_path || "";
  const { fileName, extension, fileSize } = useFileInfo(filePath);
  const [isFilePreviewOpen, setIsFilePreviewOpen] = useState(false);

  const handleOpenFilePreview = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!filePath) return;
      setIsFilePreviewOpen(true);
    },
    [filePath],
  );

  return (
    <>
      <div className="flex items-center gap-3 h-full">
        <button
          type="button"
          onClick={handleOpenFilePreview}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="h-full aspect-square rounded-sm flex-shrink-0 perfect-flat"
          aria-label={t("contentItem.clickToPreviewFile")}
        >
          <DefaultThumbnail
            contentType={CONTENT_TYPE.FILE}
            className="h-full aspect-square rounded-sm flex-shrink-0"
            iconClassName="h-8 w-8"
          />
        </button>
        <FileInfoText
          fileName={fileName}
          extension={extension}
          fileSize={fileSize}
          noteText={content.note_text || ""}
          rapidAlias={content.rapid_alias}
          isSelected={isSelected}
          content={content}
        />
      </div>

      <FilePreviewDialog
        isOpen={isFilePreviewOpen}
        onOpenChange={setIsFilePreviewOpen}
        filePath={filePath}
        systemFilePath={filePath}
      />
    </>
  );
};
