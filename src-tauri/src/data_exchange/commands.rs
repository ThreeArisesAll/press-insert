use std::path::PathBuf;
use tauri::AppHandle;

use super::helpers::{acquire_data_transfer_lock, normalize_missing_image_policy};
use super::types::*;
use super::db::ensure_data_transfer_license_active;
use super::events::{emit_progress, emit_completed, emit_failed};
use super::import::{detect_and_normalize_import_input, validate_payload, run_import};
use super::export::{validate_export_path, ensure_zip_output_path, export_custom_libraries_to_file_internal, build_export_payload};

/// Internal debug/migration command to export custom libraries as JSON.
/// Production UI flows should call `export_custom_libraries_to_file`.
#[tauri::command]
pub async fn export_custom_libraries_json(
    app_handle: AppHandle,
    input: Option<ExportCustomLibrariesJsonInput>,
) -> Result<ExportCustomLibrariesJsonResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "export")?;
    let resolved_input = input.unwrap_or_default();
    let pretty = resolved_input.pretty;
    let missing_image_policy =
        match normalize_missing_image_policy(resolved_input.missing_image_policy.as_deref()) {
            Ok(value) => value,
            Err(error) => {
                emit_failed(&app_handle, "export", "INVALID_POLICY", &error);
                return Err(error);
            }
        };
    match build_export_payload(&app_handle, pretty, missing_image_policy) {
        Ok(result) => {
            emit_completed(
                &app_handle,
                "export",
                format!(
                    "Export completed: {} libraries, {} contents",
                    result.library_count, result.content_count
                ),
            );
            Ok(result)
        }
        Err(error) => {
            emit_failed(&app_handle, "export", "EXPORT_FAILED", &error);
            Err(error)
        }
    }
}

/// Export custom libraries to a ZIP file at the specified path.
#[tauri::command]
pub async fn export_custom_libraries_to_file(
    app_handle: AppHandle,
    input: ExportCustomLibrariesToFileInput,
) -> Result<ExportCustomLibrariesToFileResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "export")?;
    let missing_image_policy =
        match normalize_missing_image_policy(input.missing_image_policy.as_deref()) {
            Ok(value) => value,
            Err(error) => {
                emit_failed(&app_handle, "export", "INVALID_POLICY", &error);
                return Err(error);
            }
        };
    let trimmed_path = input.file_path.trim();
    if trimmed_path.is_empty() {
        let error = "Export file path cannot be empty".to_string();
        emit_failed(&app_handle, "export", "INVALID_PATH", &error);
        return Err(error);
    }

    let raw_output_path = ensure_zip_output_path(&PathBuf::from(trimmed_path));
    let output_path = match validate_export_path(&raw_output_path) {
        Ok(path) => path,
        Err(error) => {
            emit_failed(&app_handle, "export", "INVALID_PATH", &error);
            return Err(error);
        }
    };

    emit_progress(
        &app_handle,
        "export",
        "prepare",
        0,
        1,
        "Preparing ZIP export",
    );
    match export_custom_libraries_to_file_internal(&app_handle, &output_path, missing_image_policy)
    {
        Ok(result) => {
            emit_progress(
                &app_handle,
                "export",
                "finalize",
                1,
                1,
                "Finalizing export file",
            );
            emit_completed(
                &app_handle,
                "export",
                format!(
                    "Export completed: {} libraries, {} contents",
                    result.library_count, result.content_count
                ),
            );
            Ok(result)
        }
        Err(error) => {
            emit_failed(&app_handle, "export", "EXPORT_FAILED", &error);
            Err(error)
        }
    }
}

/// Detect and validate the format of an import JSON payload.
#[tauri::command]
pub async fn detect_import_json_format(
    app_handle: AppHandle,
    input: DetectImportJsonFormatInput,
) -> Result<DetectImportJsonFormatResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "import")?;
    emit_progress(
        &app_handle,
        "import",
        "detect",
        0,
        1,
        "Detecting import format",
    );
    let normalized = detect_and_normalize_import_input(
        input.json_data.as_deref(),
        input.file_name.as_deref(),
        input.file_data_base64.as_deref(),
    )?;
    let stats = validate_payload(&normalized)?;
    emit_progress(
        &app_handle,
        "import",
        "detect",
        1,
        1,
        "Import format detected",
    );

    Ok(DetectImportJsonFormatResult {
        is_supported: true,
        detected_format: normalized.detected_format,
        version: normalized.version,
        library_count: stats.library_count,
        content_count: stats.content_count,
        image_count: stats.image_count,
        video_count: stats.video_count,
        audio_count: stats.audio_count,
        message: "Import format is supported".to_string(),
    })
}

/// Import custom libraries from a JSON payload with add/update/skip conflict modes.
#[tauri::command]
pub async fn import_custom_libraries_json(
    app_handle: AppHandle,
    input: ImportCustomLibrariesJsonInput,
) -> Result<ImportCustomLibrariesJsonResult, String> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "import")?;
    let mode = input.mode;

    emit_progress(&app_handle, "import", "parse", 0, 1, "Parsing import file");
    let normalized = match detect_and_normalize_import_input(
        input.json_data.as_deref(),
        input.file_name.as_deref(),
        input.file_data_base64.as_deref(),
    ) {
        Ok(value) => value,
        Err(error) => {
            emit_failed(&app_handle, "import", "DETECT_FAILED", &error);
            return Err(error);
        }
    };

    let stats = match validate_payload(&normalized) {
        Ok(value) => value,
        Err(error) => {
            emit_failed(&app_handle, "import", "VALIDATION_FAILED", &error);
            return Err(error);
        }
    };

    emit_progress(
        &app_handle,
        "import",
        "validate",
        1,
        1,
        format!(
            "Validated {} libraries and {} contents",
            stats.library_count, stats.content_count
        ),
    );

    match run_import(&app_handle, &normalized, mode, &stats) {
        Ok(counters) => {
            emit_completed(
                &app_handle,
                "import",
                format!(
                    "Import completed: +{} added, {} updated, {} skipped",
                    counters.contents_added, counters.contents_updated, counters.contents_skipped
                ),
            );
            Ok(ImportCustomLibrariesJsonResult {
                detected_format: normalized.detected_format,
                version: normalized.version,
                mode,
                libraries_processed: counters.libraries_processed,
                contents_added: counters.contents_added,
                contents_updated: counters.contents_updated,
                contents_skipped: counters.contents_skipped,
            })
        }
        Err(error) => {
            emit_failed(&app_handle, "import", "IMPORT_FAILED", &error);
            Err(error)
        }
    }
}
