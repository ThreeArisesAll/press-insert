import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getFileExtension } from "../../utils/filePreview";

export function useFileInfo(filePath: string) {
  const fileName = filePath.split("/").pop() || filePath.split("\\").pop() || "";
  const extension = getFileExtension(filePath);
  const [fileSize, setFileSize] = useState<number | null>(null);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    invoke<{ size: number }>("get_file_info", { input: { file_path: filePath } })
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
