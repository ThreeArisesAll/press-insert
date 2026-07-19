import React, { useMemo } from "react";
import { useI18n } from "../../i18n";
import { contentTypeRegistry } from "../../utils/contentTypeRegistry";
import type { Content } from "../../types";

interface ContentPreviewProps {
  content: Content;
  isSelected: boolean;
}

export const ContentPreview: React.FC<ContentPreviewProps> = ({ content, isSelected }) => {
  const { t } = useI18n();
  const def = contentTypeRegistry.get(content.content_type);

  const hasFullHeightMediaPreview = useMemo(
    () => contentTypeRegistry.hasFullHeightPreview(content),
    [content.content_type, content.file_path],
  );

  // Resolve preview component — fall back to TextPreview for unknown types
  const PreviewComponent = def?.PreviewComponent;

  return (
    <div className={`flex-1 min-w-0 ${hasFullHeightMediaPreview ? "h-full" : ""}`.trim()}>
      {PreviewComponent ?
        <PreviewComponent content={content} isSelected={isSelected} />
      : <div>{t("contentItem.filePrefix")}</div>}
    </div>
  );
};
