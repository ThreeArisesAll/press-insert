import React, { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { useI18n } from "../../i18n";
import {
  detectImportJsonFormat,
  exportCustomLibrariesToFile,
  importCustomLibrariesJson,
  type DataTransferCompletedEvent,
  type DataTransferFailedEvent,
  type DataTransferProgressEvent,
  type DetectImportJsonFormatResult,
  type ExportCustomLibrariesToFileResult,
  type ImportFilePayload,
  type ImportCustomLibrariesJsonResult,
  type ImportMode,
} from "../../api";
import {
  EVENT_DATA_TRANSFER_COMPLETED,
  EVENT_DATA_TRANSFER_FAILED,
  EVENT_DATA_TRANSFER_PROGRESS,
} from "../../constants/tauriEvents";
import { playSound } from "../../utils/sound";
import { Folder, Upload } from "../Icon";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, useModalSuccess } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";

type WizardStep = "select" | "import-file" | "import-mode" | "running" | "result";
type WizardOperation = "export" | "import";

interface WizardResult {
  operation: WizardOperation;
  summary: string;
  details: string[];
}

export interface LibraryImportExportWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportFinished?: () => void | Promise<void>;
  isProUser?: boolean;
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) {
      return message;
    }
  }
  return fallback;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export const LibraryImportExportWizardModal: React.FC<LibraryImportExportWizardModalProps> = ({
  isOpen,
  onClose,
  onImportFinished,
  isProUser = true,
}) => {
  const { t } = useI18n();
  const { markSuccess, successRef } = useModalSuccess();
  const [step, setStep] = useState<WizardStep>("select");
  const [operation, setOperation] = useState<WizardOperation>("export");
  const [importMode, setImportMode] = useState<ImportMode>("incremental");
  const [importFileName, setImportFileName] = useState("");
  const [importPayload, setImportPayload] = useState<ImportFilePayload | null>(null);
  const [detectedFormat, setDetectedFormat] = useState<DetectImportJsonFormatResult | null>(null);
  const [progress, setProgress] = useState<DataTransferProgressEvent | null>(null);
  const [displayProgressPercent, setDisplayProgressPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<WizardResult | null>(null);
  const isDataTransferEnabled = isProUser;

  const resetWizard = useCallback(() => {
    setStep("select");
    setOperation("export");
    setImportMode("incremental");
    setImportFileName("");
    setImportPayload(null);
    setDetectedFormat(null);
    setProgress(null);
    setDisplayProgressPercent(0);
    setError(null);
    setIsRunning(false);
    setResult(null);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      resetWizard();
    }
  }, [isOpen, resetWizard]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let mounted = true;
    let unlistenProgress: (() => void) | null = null;
    let unlistenCompleted: (() => void) | null = null;
    let unlistenFailed: (() => void) | null = null;

    const register = async () => {
      try {
        const progressUnlisten = await listen<DataTransferProgressEvent>(EVENT_DATA_TRANSFER_PROGRESS, (event) => {
          if (mounted) {
            setProgress(event.payload);
          }
        });
        if (!mounted) {
          progressUnlisten();
          return;
        }
        unlistenProgress = progressUnlisten;

        const completedUnlisten = await listen<DataTransferCompletedEvent>(EVENT_DATA_TRANSFER_COMPLETED, () => {
          if (mounted) {
            setIsRunning(false);
          }
        });
        if (!mounted) {
          completedUnlisten();
          return;
        }
        unlistenCompleted = completedUnlisten;

        const failedUnlisten = await listen<DataTransferFailedEvent>(EVENT_DATA_TRANSFER_FAILED, (event) => {
          if (mounted) {
            setIsRunning(false);
            setError(event.payload.message);
          }
        });
        if (!mounted) {
          failedUnlisten();
          return;
        }
        unlistenFailed = failedUnlisten;
      } catch (listenError) {
        if (mounted) {
          setIsRunning(false);
          setError(listenError instanceof Error ? listenError.message : "Failed to subscribe to data transfer events.");
        }
      }
    };

    void register();
    return () => {
      mounted = false;
      if (unlistenProgress) unlistenProgress();
      if (unlistenCompleted) unlistenCompleted();
      if (unlistenFailed) unlistenFailed();
    };
  }, [isOpen]);

  const progressPercent = useMemo(() => {
    if (!progress) return 0;
    return Math.max(0, Math.min(100, progress.percent));
  }, [progress]);

  useEffect(() => {
    if (step !== "running") {
      return;
    }
    setDisplayProgressPercent((current) => Math.max(current, progressPercent));
  }, [step, progressPercent]);

  const closeModal = useCallback(() => {
    if (isRunning) return;
    onClose();
  }, [isRunning, onClose]);

  const handleExport = useCallback(async () => {
    if (!isDataTransferEnabled) {
      setError(t("libraryImportExport.premiumGate"));
      return;
    }
    setError(null);
    setProgress(null);
    setDisplayProgressPercent(0);
    setIsRunning(true);
    setStep("running");

    try {
      const selectedPath = await save({
        title: "Export ZIP Bundle",
        defaultPath: "press-insert.zip",
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      });
      if (typeof selectedPath !== "string" || !selectedPath.trim()) {
        setResult({ operation: "export", summary: t("libraryImportExport.exportCanceled"), details: [] });
        setStep("result");
        return;
      }
      const exportResult: ExportCustomLibrariesToFileResult = await exportCustomLibrariesToFile(
        selectedPath,
        "best-effort",
      );

      const fileCount =
        (exportResult.image_count ?? 0) + (exportResult.video_count ?? 0) + (exportResult.audio_count ?? 0);
      const skippedFileCount =
        (exportResult.skipped_image_count ?? 0) +
        (exportResult.skipped_video_count ?? 0) +
        (exportResult.skipped_audio_count ?? 0);
      const details = [
        t("libraryImportExport.resultLibraries", { count: exportResult.library_count }),
        t("libraryImportExport.resultContents", { count: exportResult.content_count }),
        t("libraryImportExport.resultFiles", { count: fileCount }),
        t("libraryImportExport.resultSkippedFiles", { count: skippedFileCount }),
        t("libraryImportExport.resultFile", { path: exportResult.file_path }),
      ];
      if (exportResult.warnings.length > 0) {
        details.push(t("libraryImportExport.resultWarnings", { text: exportResult.warnings[0] }));
      }

      setResult({
        operation: "export",
        summary:
          exportResult.used_fallback ?
            t("libraryImportExport.exportFallbackSuccess")
          : t("libraryImportExport.exportSuccess"),
        details,
      });
      setStep("result");
    } catch (loadError) {
      setError(extractErrorMessage(loadError, "Failed to export data."));
      setStep("result");
    } finally {
      setIsRunning(false);
    }
  }, [isDataTransferEnabled]);

  const handleImportFileSelected = useCallback(
    async (file: File) => {
      if (!isDataTransferEnabled) {
        setError(t("libraryImportExport.premiumGate"));
        return;
      }
      setError(null);
      setIsRunning(true);
      setImportFileName(file.name);
      setImportPayload(null);
      setDetectedFormat(null);
      try {
        const lowerName = file.name.toLowerCase();
        const isZipFile = lowerName.endsWith(".zip");
        if (!isZipFile) {
          setError(t("libraryImportExport.importError"));
          return;
        }

        const nextPayload: ImportFilePayload = {
          fileName: file.name,
          fileDataBase64: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
        };

        const detection = await detectImportJsonFormat(nextPayload);
        if (!detection.is_supported) {
          setError(detection.message || t("libraryImportExport.importFormatError"));
          return;
        }
        setImportPayload(nextPayload);
        setDetectedFormat(detection);
        setStep("import-mode");
      } catch (loadError) {
        setError(extractErrorMessage(loadError, t("libraryImportExport.importInvalidError")));
      } finally {
        setIsRunning(false);
      }
    },
    [isDataTransferEnabled],
  );

  const handleImport = useCallback(async () => {
    if (!isDataTransferEnabled) {
      setError(t("libraryImportExport.premiumGate"));
      setStep("result");
      return;
    }
    if (!importPayload) return;
    setError(null);
    setProgress(null);
    setDisplayProgressPercent(0);
    setIsRunning(true);
    setStep("running");

    try {
      const importResult: ImportCustomLibrariesJsonResult = await importCustomLibrariesJson(importPayload, importMode);
      if (onImportFinished) {
        await onImportFinished();
      }
      playSound("/sounds/success-3.mp3");
      markSuccess();
      setResult({
        operation: "import",
        summary: t("libraryImportExport.importSuccess"),
        details: [
          t("libraryImportExport.importLibrariesProcessed", { count: importResult.libraries_processed }),
          t("libraryImportExport.importAdded", { count: importResult.contents_added }),
          t("libraryImportExport.importUpdated", { count: importResult.contents_updated }),
          t("libraryImportExport.importSkipped", { count: importResult.contents_skipped }),
        ],
      });
      setStep("result");
    } catch (loadError) {
      setError(extractErrorMessage(loadError, "Failed to import data."));
      setStep("result");
    } finally {
      setIsRunning(false);
    }
  }, [importMode, importPayload, isDataTransferEnabled, onImportFinished]);

  const handleConfirmShortcut = useCallback(() => {
    if (step === "import-mode") {
      void handleImport();
      return;
    }

    if (step === "result") {
      resetWizard();
    }
  }, [step, handleImport, resetWizard]);

  const isConfirmShortcutDisabled = step !== "import-mode" && step !== "result";

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={closeModal}
      successRef={successRef}
      onConfirmShortcut={handleConfirmShortcut}
      isConfirmShortcutDisabled={isConfirmShortcutDisabled}
      title={t("libraryImportExport.title")}
      maxWidth="lg"
    >
      {step === "select" && (
        <ModalSection>
          <p className="bg-foreground/20 p-4 rounded-xl text-xs text-foreground perfect-flat">
            {t("libraryImportExport.description")}
          </p>
          {!isDataTransferEnabled && <ModalAlert>{t("libraryImportExport.premiumGate")}</ModalAlert>}
          <div className="grid grid-cols-1">
            <button
              type="button"
              className="p-4 rounded-t-xl bg-surface border-b border-border/20 hover:bg-border/20 text-left transition-colors duration-200 perfect-flat disabled:opacity-40 disabled:cursor-not-allowed"
              onClick={() => {
                setOperation("export");
                void handleExport();
              }}
              disabled={!isDataTransferEnabled}
            >
              <div className="flex items-center text-foreground">{t("libraryImportExport.exportZip")}</div>
              <p className="mt-1 text-xs text-foreground-variant">{t("libraryImportExport.exportZipDesc")}</p>
            </button>
            <button
              type="button"
              className="p-4 rounded-b-xl bg-surface hover:bg-border/20 text-left transition-colors duration-200 perfect-flat disabled:opacity-40 disabled:cursor-not-allowed"
              onClick={() => {
                setOperation("import");
                setError(null);
                setStep("import-file");
              }}
              disabled={!isDataTransferEnabled}
            >
              <div className="flex items-center text-foreground">{t("libraryImportExport.importFile")}</div>
              <p className="mt-1 text-xs text-foreground-variant">{t("libraryImportExport.importFileDesc")}</p>
            </button>
          </div>
          <ModalActions>
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={closeModal}>
              {t("libraryImportExport.close")}
            </ModalButton>
          </ModalActions>
        </ModalSection>
      )}

      {step === "import-file" && (
        <ModalSection>
          <div className="flex items-center min-w-0">
            <label
              htmlFor="library-import-file-input"
              className="inline-flex shrink-0 items-center justify-center p-4 rounded-l-xl bg-secondary text-foreground cursor-pointer transition-colors duration-200 perfect-flat hover:bg-primary text-sm uppercase"
            >
              {t("libraryImportExport.chooseFile")}
            </label>
            <p
              className="bg-surface p-4 rounded-r-xl min-w-0 flex-1 truncate text-sm text-foreground-variant"
              title={importFileName || undefined}
            >
              {importFileName || t("libraryImportExport.noFile")}
            </p>
          </div>
          <input
            id="library-import-file-input"
            type="file"
            accept=".zip,application/zip"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void handleImportFileSelected(file);
              }
            }}
          />
          {error && <ModalAlert>{error}</ModalAlert>}
        </ModalSection>
      )}

      {step === "import-mode" && detectedFormat && (
        <ModalSection>
          <p className="p-4 bg-foreground/20 rounded-xl text-xs text-foreground perfect-flat">
            {t("libraryImportExport.zipContains")}{" "}
            {t("libraryImportExport.libraries", { count: detectedFormat.library_count })} {"|"}{" "}
            {t("libraryImportExport.contents", { count: detectedFormat.content_count })}
          </p>
          <div>
            <label className="flex w-full items-center bg-surface p-4 rounded-t-xl gap-1.5 select-none text-left text-sm text-foreground perfect-flat border-b border-border/20 hover:bg-border/20 cursor-pointer">
              <input
                type="radio"
                name="import-mode"
                checked={importMode === "incremental"}
                onChange={() => setImportMode("incremental")}
                className="h-3 w-3 appearance-none rounded-full border-2 border-foreground-variant checked:border-primary checked:bg-primary perfect-flat cursor-pointer"
              />
              <span>{t("libraryImportExport.incremental")}</span>
            </label>
            <label className="flex w-full items-center bg-surface p-4 rounded-b-xl gap-1.5 select-none text-left text-sm text-foreground perfect-flat hover:bg-border/20 cursor-pointer">
              <input
                type="radio"
                name="import-mode"
                checked={importMode === "overwrite"}
                onChange={() => setImportMode("overwrite")}
                className="h-3 w-3 appearance-none rounded-full border-2 border-foreground-variant checked:border-primary checked:bg-primary perfect-flat cursor-pointer"
              />
              <span>{t("libraryImportExport.overwrite")}</span>
            </label>
          </div>
          <ModalActions>
            <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={closeModal}>
              {t("libraryImportExport.close")}
            </ModalButton>
            <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={() => void handleImport()}>
              {t("libraryImportExport.import")}
            </ModalButton>
          </ModalActions>
        </ModalSection>
      )}

      {step === "running" && (
        <ModalSection>
          <p className="bg-foreground/20 p-4 rounded-xl text-xs text-foreground perfect-flat">
            {operation === "export" ? t("libraryImportExport.exporting") : t("libraryImportExport.importing")}
          </p>
          <div className="flex flex-col bg-surface p-4 rounded-xl text-sm text-foreground perfect-flat space-y-2">
            <div className="relative w-full h-2 rounded-full bg-surface-variant overflow-hidden">
              <div
                data-testid="data-transfer-progress-fill"
                className="absolute inset-y-0 left-0 w-full bg-secondary origin-left transition-transform duration-200"
                style={{ transform: `scaleX(${displayProgressPercent / 100})` }}
              />
            </div>
            <p>{progress?.message ?? t("libraryImportExport.preparing")}</p>
          </div>
        </ModalSection>
      )}

      {step === "result" && (
        <ModalSection>
          <p className="bg-foreground/20 p-4 rounded-xl text-xs text-foreground perfect-flat">
            {result?.summary ?? t("libraryImportExport.finished")}
          </p>
          {result && result.details.length > 0 && (
            <div className="bg-surface p-4 rounded-xl perfect-flat space-y-2">
              {result.details.map((line) => (
                <p key={line} className="text-sm text-foreground">
                  {line}
                </p>
              ))}
            </div>
          )}
          {error && <ModalAlert>{error}</ModalAlert>}
        </ModalSection>
      )}

      {step === "import-file" && (
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={closeModal}>
            {t("libraryImportExport.close")}
          </ModalButton>
          <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={() => setStep("select")}>
            {t("libraryImportExport.back")}
          </ModalButton>
        </ModalActions>
      )}

      {step === "result" && (
        <ModalActions>
          <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={closeModal}>
            {t("libraryImportExport.close")}
          </ModalButton>
          <ModalButton variant="secondary" className={MODAL_FOOTER_BUTTON_CLASS} onClick={resetWizard}>
            {t("libraryImportExport.resetWizard")}
          </ModalButton>
        </ModalActions>
      )}
    </ModalTemplate>
  );
};

export default LibraryImportExportWizardModal;
