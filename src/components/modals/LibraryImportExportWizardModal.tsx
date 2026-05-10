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
} from "../../api/tauri";
import { isTauriEnvironment } from "../../utils/tauriEnvironment";
import { Folder, Upload } from "../icons";
import ModalTemplate, { ModalActions, ModalButton, ModalSection } from "./common/ModalTemplate";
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
  isPremiumUser?: boolean;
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
  isPremiumUser = true,
}) => {
  const { t } = useI18n();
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
  const isDataTransferEnabled = isPremiumUser;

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
    if (!isOpen || !isTauriEnvironment()) {
      return;
    }

    let mounted = true;
    let unlistenProgress: (() => void) | null = null;
    let unlistenCompleted: (() => void) | null = null;
    let unlistenFailed: (() => void) | null = null;

    const register = async () => {
      try {
        const progressUnlisten = await listen<DataTransferProgressEvent>(
          "data-transfer://progress",
          (event) => {
            if (mounted) {
              setProgress(event.payload);
            }
          },
        );
        if (!mounted) {
          progressUnlisten();
          return;
        }
        unlistenProgress = progressUnlisten;

        const completedUnlisten = await listen<DataTransferCompletedEvent>(
          "data-transfer://completed",
          () => {
            if (mounted) {
              setIsRunning(false);
            }
          },
        );
        if (!mounted) {
          completedUnlisten();
          return;
        }
        unlistenCompleted = completedUnlisten;

        const failedUnlisten = await listen<DataTransferFailedEvent>(
          "data-transfer://failed",
          (event) => {
            if (mounted) {
              setIsRunning(false);
              setError(event.payload.message);
            }
          },
        );
        if (!mounted) {
          failedUnlisten();
          return;
        }
        unlistenFailed = failedUnlisten;
      } catch (listenError) {
        if (mounted) {
          setIsRunning(false);
          setError(
            listenError instanceof Error
              ? listenError.message
              : "Failed to subscribe to data transfer events.",
          );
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
        defaultPath: "press-insert-custom-libraries.zip",
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      });
      if (typeof selectedPath !== "string" || !selectedPath.trim()) {
        setResult({
          operation: "export",
          summary: t("libraryImportExport.exportCanceled"),
          details: [],
        });
        setStep("result");
        return;
      }
      if (!isTauriEnvironment()) {
        throw new Error("Export is only available in Tauri environment.");
      }

      const exportResult: ExportCustomLibrariesToFileResult = await exportCustomLibrariesToFile(
        selectedPath,
        "best-effort",
      );

      const details = [
        t("libraryImportExport.resultLibraries", { count: exportResult.library_count }),
        t("libraryImportExport.resultContents", { count: exportResult.content_count }),
        t("libraryImportExport.resultImages", { count: exportResult.image_count }),
        t("libraryImportExport.resultVideos", { count: exportResult.video_count }),
        t("libraryImportExport.resultAudios", { count: exportResult.audio_count }),
        t("libraryImportExport.resultNoteImages", { count: exportResult.note_image_count }),
        t("libraryImportExport.resultSkippedImages", { count: exportResult.skipped_image_count }),
        t("libraryImportExport.resultSkippedVideos", { count: exportResult.skipped_video_count }),
        t("libraryImportExport.resultSkippedAudios", { count: exportResult.skipped_audio_count }),
        t("libraryImportExport.resultSkippedNoteImages", {
          count: exportResult.skipped_note_image_count,
        }),
        t("libraryImportExport.resultFile", { path: exportResult.file_path }),
      ];
      if (exportResult.warnings.length > 0) {
        details.push(t("libraryImportExport.resultWarnings", { text: exportResult.warnings[0] }));
      }

      setResult({
        operation: "export",
        summary: exportResult.used_fallback
          ? t("libraryImportExport.exportFallbackSuccess")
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
        const isCpqFile = lowerName.endsWith(".cpq");
        if (!isZipFile && !isCpqFile) {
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
      const importResult: ImportCustomLibrariesJsonResult = await importCustomLibrariesJson(
        importPayload,
        importMode,
      );
      if (onImportFinished) {
        await onImportFinished();
      }
      setResult({
        operation: "import",
        summary: t("libraryImportExport.importSuccess"),
        details: [
          t("libraryImportExport.importLibrariesProcessed", {
            count: importResult.libraries_processed,
          }),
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
      onConfirmShortcut={handleConfirmShortcut}
      isConfirmShortcutDisabled={isConfirmShortcutDisabled}
      title={t("libraryImportExport.title")}
      maxWidth="lg"
    >
      {step === "select" && (
        <ModalSection>
          <p className="text-sm text-foreground-variant">{t("libraryImportExport.description")}</p>
          {!isDataTransferEnabled && (
            <ModalAlert>{t("libraryImportExport.premiumGate")}</ModalAlert>
          )}
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              className="p-4 rounded-xl bg-surface hover:bg-surface-variant text-left transition-colors duration-200 perfect-flat disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={() => {
                setOperation("export");
                void handleExport();
              }}
              disabled={!isDataTransferEnabled}
            >
              <div className="flex items-center gap-2 text-foreground">
                <Folder className="w-5 h-5" />
                {t("libraryImportExport.exportZip")}
              </div>
              <p className="mt-1 text-sm text-foreground-variant">
                {t("libraryImportExport.exportZipDesc")}
              </p>
            </button>
            <button
              type="button"
              className="p-4 rounded-xl bg-surface hover:bg-surface-variant text-left transition-colors duration-200 perfect-flat disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={() => {
                setOperation("import");
                setError(null);
                setStep("import-file");
              }}
              disabled={!isDataTransferEnabled}
            >
              <div className="flex items-center gap-2 text-foreground">
                <Upload className="w-5 h-5" />
                {t("libraryImportExport.importFile")}
              </div>
              <p className="mt-1 text-sm text-foreground-variant">
                {t("libraryImportExport.importFileDesc")}
              </p>
            </button>
          </div>
        </ModalSection>
      )}

      {step === "import-file" && (
        <ModalSection>
          <p className="text-sm text-foreground-variant">{t("libraryImportExport.choosePrompt")}</p>
          <div className="flex items-center gap-4 min-w-0">
            <label
              htmlFor="library-import-file-input"
              className="inline-flex shrink-0 items-center justify-center p-4 rounded-lg bg-secondary text-foreground cursor-pointer transition-colors duration-200 perfect-flat hover:bg-tertiary text-sm uppercase"
            >
              {t("libraryImportExport.chooseFile")}
            </label>
            <p
              className="min-w-0 flex-1 truncate text-sm text-foreground-variant"
              title={importFileName || undefined}
            >
              {importFileName || t("libraryImportExport.noFile")}
            </p>
          </div>
          <input
            id="library-import-file-input"
            type="file"
            accept=".zip,.cpq,application/zip,application/octet-stream"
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
          <p className="text-sm text-foreground-variant">
            {t("libraryImportExport.detectedFormat", { format: detectedFormat.detected_format })},{" "}
            {t("libraryImportExport.libraries", { count: detectedFormat.library_count })},{" "}
            {t("libraryImportExport.contents", { count: detectedFormat.content_count })}
          </p>
          <div className="space-y-2">
            <label className="flex items-center gap-2 p-4 bg-surface rounded-lg cursor-pointer perfect-flat">
              <input
                type="radio"
                name="import-mode"
                checked={importMode === "incremental"}
                onChange={() => setImportMode("incremental")}
              />
              <span className="text-sm text-foreground">
                {t("libraryImportExport.incremental")}
              </span>
            </label>
            <label className="flex items-center gap-2 p-4 bg-surface rounded-lg cursor-pointer perfect-flat">
              <input
                type="radio"
                name="import-mode"
                checked={importMode === "overwrite"}
                onChange={() => setImportMode("overwrite")}
              />
              <span className="text-sm text-foreground">{t("libraryImportExport.overwrite")}</span>
            </label>
          </div>
          <ModalActions>
            <ModalButton variant="surface" onClick={closeModal}>
              {t("libraryImportExport.close")}
            </ModalButton>
            <ModalButton variant="secondary" onClick={() => void handleImport()}>
              {t("libraryImportExport.import")}
            </ModalButton>
          </ModalActions>
        </ModalSection>
      )}

      {step === "running" && (
        <ModalSection>
          <p className="text-foreground">
            {operation === "export"
              ? t("libraryImportExport.exporting")
              : t("libraryImportExport.importing")}
          </p>
          <div className="relative w-full h-2 rounded-full bg-surface overflow-hidden">
            <div
              data-testid="data-transfer-progress-fill"
              className="absolute inset-y-0 left-0 w-full bg-secondary origin-left transition-transform duration-200"
              style={{ transform: `scaleX(${displayProgressPercent / 100})` }}
            />
          </div>
          <p className="text-sm text-foreground-variant">
            {progress?.message ?? t("libraryImportExport.preparing")}
          </p>
        </ModalSection>
      )}

      {step === "result" && (
        <ModalSection>
          <p className="text-foreground">{result?.summary ?? t("libraryImportExport.finished")}</p>
          <div className="space-y-2">
            {result?.details.map((line) => (
              <p key={line} className="text-sm text-foreground-variant">
                {line}
              </p>
            ))}
          </div>
          {error && <ModalAlert>{error}</ModalAlert>}
        </ModalSection>
      )}

      {step !== "running" && step !== "import-mode" && (
        <ModalActions>
          <ModalButton variant="surface" onClick={closeModal}>
            {t("libraryImportExport.close")}
          </ModalButton>
          {step === "result" && (
            <ModalButton variant="secondary" onClick={resetWizard}>
              {t("libraryImportExport.resetWizard")}
            </ModalButton>
          )}
        </ModalActions>
      )}
    </ModalTemplate>
  );
};

export default LibraryImportExportWizardModal;
