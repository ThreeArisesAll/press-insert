/**
 * Data Exchange API (import/export)
 */

import { invoke } from "@tauri-apps/api/core";

export type ImportMode = "incremental" | "overwrite";
export type ExportMissingImagePolicy = "strict" | "best-effort";

export interface ImportFilePayload {
  fileName?: string;
  fileDataBase64?: string;
}

interface ExportCustomLibrariesJsonResult {
  json_data: string;
  file_name: string;
  library_count: number;
  content_count: number;
  image_count: number;
  video_count: number;
  audio_count: number;
  skipped_image_count: number;
  skipped_video_count: number;
  skipped_audio_count: number;
  warnings: string[];
}

export interface ExportCustomLibrariesToFileResult {
  file_path: string;
  file_name: string;
  used_fallback: boolean;
  library_count: number;
  content_count: number;
  image_count: number;
  video_count: number;
  audio_count: number;
  skipped_image_count: number;
  skipped_video_count: number;
  skipped_audio_count: number;
  warnings: string[];
}

export interface DetectImportJsonFormatResult {
  is_supported: boolean;
  detected_format: string;
  version: number | null;
  library_count: number;
  content_count: number;
  image_count: number;
  video_count: number;
  audio_count: number;
  message: string;
}

export interface ImportCustomLibrariesJsonResult {
  detected_format: string;
  version: number | null;
  mode: ImportMode;
  libraries_processed: number;
  contents_added: number;
  contents_updated: number;
  contents_skipped: number;
}

export interface DataTransferProgressEvent {
  operation: "import" | "export";
  phase: string;
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface DataTransferCompletedEvent {
  operation: "import" | "export";
  message: string;
}

export interface DataTransferFailedEvent {
  operation: "import" | "export";
  code: string;
  message: string;
}

/**
 * Internal debug/migration helper.
 * Do not use this in feature UI flows; prefer `exportCustomLibrariesToFile`.
 */
async function exportCustomLibrariesJsonInternal(
  pretty = true,
  missingImagePolicy: ExportMissingImagePolicy = "strict",
): Promise<ExportCustomLibrariesJsonResult> {
  return invoke<ExportCustomLibrariesJsonResult>("export_custom_libraries_json", {
    input: { pretty, missing_image_policy: missingImagePolicy },
  });
}

export async function exportCustomLibrariesToFile(
  filePath: string,
  missingImagePolicy: ExportMissingImagePolicy = "strict",
): Promise<ExportCustomLibrariesToFileResult> {
  return invoke<ExportCustomLibrariesToFileResult>("export_custom_libraries_to_file", {
    input: { file_path: filePath, missing_image_policy: missingImagePolicy },
  });
}

export async function detectImportJsonFormat(payload: ImportFilePayload): Promise<DetectImportJsonFormatResult> {
  return invoke<DetectImportJsonFormatResult>("detect_import_json_format", {
    input: { file_name: payload.fileName ?? null, file_data_base64: payload.fileDataBase64 ?? null },
  });
}

export async function importCustomLibrariesJson(
  payload: ImportFilePayload,
  mode: ImportMode,
): Promise<ImportCustomLibrariesJsonResult> {
  return invoke<ImportCustomLibrariesJsonResult>("import_custom_libraries_json", {
    input: { file_name: payload.fileName ?? null, file_data_base64: payload.fileDataBase64 ?? null, mode },
  });
}
