import React, { useCallback, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import ModalTemplate, { ModalSection, ModalActions, ModalButton } from "./common/ModalTemplate";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import { useI18n } from "../../i18n";
import { useModalStore } from "../../store";
import { findLostFiles, type FindLostFilesResult } from "../../api";
import { useLibraryRefresh } from "../../hooks/useLibraryRefresh";
import { Folder, Plus, X } from "../Icon";
import { errorMessage } from "../../utils/errors";

const MAX_DIRECTORIES = 5;

export function FindLostFilesModal(): React.JSX.Element {
  const { t } = useI18n();
  const isOpen = useModalStore((s) => s.isModalOpen("findLostFiles"));
  const closeModal = useModalStore((s) => s.closeModal);
  const onClose = useCallback(() => closeModal("findLostFiles"), [closeModal]);
  const { reloadAllData } = useLibraryRefresh();
  const [directories, setDirectories] = useState<string[]>([""]);
  const [isScanning, setIsScanning] = useState(false);
  const [result, setResult] = useState<FindLostFilesResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleBrowse = async (index: number) => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === "string") {
        setDirectories((prev) => prev.map((d, i) => (i === index ? selected : d)));
      }
    } catch {
      // user cancelled or dialog unavailable
    }
  };

  const handleDirectoryChange = (index: number, value: string) => {
    setDirectories((prev) => prev.map((d, i) => (i === index ? value : d)));
  };

  const handleAddDirectory = () => {
    if (directories.length < MAX_DIRECTORIES) {
      setDirectories((prev) => [...prev, ""]);
    }
  };

  const handleRemoveDirectory = (index: number) => {
    setDirectories((prev) => prev.filter((_, i) => i !== index));
  };

  const handleScan = async () => {
    setIsScanning(true);
    setError(null);
    setResult(null);
    try {
      const trimmed = directories.map((d) => d.trim()).filter((d) => d.length > 0);
      const res = await findLostFiles(trimmed.length > 0 ? trimmed : null);
      setResult(res);
      // When files were relinked, the DB updated `file_path` for matched
      // contents across any library — reload all data so the store stays in sync.
      if (res.found_count > 0) {
        await reloadAllData();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setIsScanning(false);
    }
  };

  const handleClose = () => {
    if (isScanning) return;
    setResult(null);
    setError(null);
    onClose();
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={handleClose}
      title={<span>{t("findLostFiles.title")}</span>}
      footer={
        <ModalActions>
          <ModalButton
            variant="surface"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={handleClose}
            disabled={isScanning}
          >
            {t("common.close")}
          </ModalButton>
          <ModalButton className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleScan} disabled={isScanning}>
            {isScanning ? t("findLostFiles.scanning") : t("findLostFiles.scan")}
          </ModalButton>
        </ModalActions>
      }
    >
      <ModalSection>
        <div className="relative flex flex-col mb-4">
          <p className="text-xs text-foreground bg-foreground/20 rounded-t-xl p-4">{t("findLostFiles.description")}</p>

          <div className="bg-surface p-4 space-y-2">
            <p className="text-xs font-semibold text-foreground">{t("findLostFiles.scanDirectories")}</p>
            {directories.map((dir, index) => (
              <div key={index} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={dir}
                  onChange={(e) => handleDirectoryChange(index, e.target.value)}
                  placeholder={t("findLostFiles.directoryPlaceholder")}
                  disabled={isScanning}
                  className="flex-1 p-3 bg-background rounded-sm text-foreground text-xs placeholder:text-foreground-variant perfect-flat"
                />
                <button
                  type="button"
                  onClick={() => handleBrowse(index)}
                  disabled={isScanning}
                  className="inline-flex items-center justify-center w-10 h-10 rounded-sm bg-background text-foreground shrink-0 transition-colors duration-200 hover:bg-primary perfect-flat disabled:opacity-40"
                  aria-label={t("findLostFiles.browse")}
                >
                  <Folder className="w-4 h-4" />
                </button>
                {directories.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveDirectory(index)}
                    disabled={isScanning}
                    className="inline-flex items-center justify-center w-10 h-10 rounded-sm bg-background text-foreground shrink-0 transition-colors duration-200 hover:bg-destructive perfect-flat disabled:opacity-40"
                    aria-label={t("findLostFiles.removeDirectory")}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
            {directories.length < MAX_DIRECTORIES && (
              <button
                type="button"
                onClick={handleAddDirectory}
                disabled={isScanning}
                className="inline-flex items-center gap-1.5 !mt-4 text-xs text-foreground-variant hover:text-primary transition-colors duration-200 perfect-flat"
              >
                <Plus className="w-3 h-3" />
                {t("findLostFiles.addDirectory")}
              </button>
            )}
          </div>

          <p className="text-xs text-foreground bg-foreground/20 rounded-b-xl p-4">
            {t("findLostFiles.scanDirectoriesDesc")}
          </p>
        </div>

        {error && <div className="p-4 bg-destructive/20 rounded-xl text-xs text-destructive mb-4">{error}</div>}

        {result && (
          <div className="p-4 bg-foreground/20 rounded-xl text-xs text-foreground mb-4">
            {result.found_count > 0 ?
              <p>{t("findLostFiles.resultFound", { found: result.found_count, lost: result.lost_count })}</p>
            : result.lost_count === 0 ?
              <p>{t("findLostFiles.noLostFiles")}</p>
            : <p>{t("findLostFiles.resultNotFound", { lost: result.lost_count })}</p>}
            {result.scanned_directories.length > 0 && (
              <p className="mt-2 text-foreground-variant">
                {t("findLostFiles.scannedDirs")}:
                <br />
                {result.scanned_directories.map((d) => `• ${d}`).join("\n")}
              </p>
            )}
          </div>
        )}
      </ModalSection>
    </ModalTemplate>
  );
}
