import { useEffect, useState } from "react";
import { getFileInfo } from "../../api";
import { getFileExtension } from "../../utils/filePreview";

export function useFileInfo(filePath: string) {
  const fileName = filePath.split("/").pop() || filePath.split("\\").pop() || "";
  const extension = getFileExtension(filePath);
  const [fileSize, setFileSize] = useState<number | null>(null);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    getFileInfo(filePath)
      .then((info) => {
        if (!cancelled) setFileSize(info.size);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  return { fileName, extension, fileSize };
}
