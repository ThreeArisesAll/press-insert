use std::path::PathBuf;
use tauri::AppHandle;

use super::events::{emit_completed, emit_failed, emit_progress};
use super::export::{
    ensure_zip_output_path, export_custom_libraries_to_file_internal, validate_export_path,
};
use super::helpers::{acquire_data_transfer_lock, normalize_missing_media_policy};
use super::import::{detect_and_normalize_import_input, run_import, validate_payload};
use super::types::*;
use crate::error::PressInsertError;
use crate::services::is_premium_entitled;

/// Export custom libraries to a ZIP file at the specified path.
fn export_custom_libraries_to_file_sync(
    app_handle: AppHandle,
    input: ExportCustomLibrariesToFileInput,
) -> Result<ExportCustomLibrariesToFileResult, PressInsertError> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "export")?;
    let fail = |code: &str, error: String| -> PressInsertError {
        emit_failed(&app_handle, "export", code, &error);
        PressInsertError::from(error)
    };
    let missing_media_policy =
        match normalize_missing_media_policy(input.missing_media_policy.as_deref()) {
            Ok(value) => value,
            Err(e) => return Err(fail("INVALID_POLICY", e)),
        };
    let trimmed_path = input.file_path.trim();
    if trimmed_path.is_empty() {
        return Err(fail(
            "INVALID_PATH",
            "Export file path cannot be empty".into(),
        ));
    }

    let raw_output_path = ensure_zip_output_path(&PathBuf::from(trimmed_path));
    let output_path = match validate_export_path(&raw_output_path) {
        Ok(path) => path,
        Err(e) => return Err(fail("INVALID_PATH", e)),
    };

    emit_progress(
        &app_handle,
        "export",
        "prepare",
        0,
        1,
        "Preparing ZIP export",
    );
    match export_custom_libraries_to_file_internal(&app_handle, &output_path, missing_media_policy)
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
        Err(e) => Err(fail("EXPORT_FAILED", e)),
    }
}

/// Detect and validate the format of an import JSON payload.
fn detect_import_json_format_sync(
    app_handle: AppHandle,
    input: DetectImportJsonFormatInput,
) -> Result<DetectImportJsonFormatResult, PressInsertError> {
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
        file_count: stats.file_count,
        message: "Import format is supported".to_string(),
    })
}

/// Import custom libraries from a JSON payload with add/update/skip conflict modes.
fn import_custom_libraries_json_sync(
    app_handle: AppHandle,
    input: ImportCustomLibrariesJsonInput,
) -> Result<ImportCustomLibrariesJsonResult, PressInsertError> {
    let _lock_guard = acquire_data_transfer_lock()?;
    ensure_data_transfer_license_active(&app_handle, "import")?;
    let mode = input.mode;
    let fail = |code: &str, error: String| -> PressInsertError {
        emit_failed(&app_handle, "import", code, &error);
        PressInsertError::from(error)
    };

    emit_progress(&app_handle, "import", "parse", 0, 1, "Parsing import file");
    let normalized = match detect_and_normalize_import_input(
        input.json_data.as_deref(),
        input.file_name.as_deref(),
        input.file_data_base64.as_deref(),
    ) {
        Ok(value) => value,
        Err(e) => return Err(fail("DETECT_FAILED", e)),
    };

    let stats = match validate_payload(&normalized) {
        Ok(value) => value,
        Err(e) => return Err(fail("VALIDATION_FAILED", e)),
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
        Err(e) => Err(fail("IMPORT_FAILED", e)),
    }
}

fn ensure_data_transfer_license_active(
    app_handle: &AppHandle,
    operation: &str,
) -> Result<(), String> {
    if !is_premium_entitled(app_handle) {
        emit_failed(
            app_handle,
            operation,
            "LICENSE_REQUIRED",
            super::DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE,
        );
        return Err(super::DATA_TRANSFER_LICENSE_REQUIRED_MESSAGE.to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn export_custom_libraries_to_file(
    app_handle: AppHandle,
    input: ExportCustomLibrariesToFileInput,
) -> Result<ExportCustomLibrariesToFileResult, PressInsertError> {
    crate::database::blocking::run_storage_task(move || {
        export_custom_libraries_to_file_sync(app_handle, input)
    })
    .await
}

#[tauri::command]
pub async fn detect_import_json_format(
    app_handle: AppHandle,
    input: DetectImportJsonFormatInput,
) -> Result<DetectImportJsonFormatResult, PressInsertError> {
    crate::database::blocking::run_storage_task(move || {
        detect_import_json_format_sync(app_handle, input)
    })
    .await
}

#[tauri::command]
pub async fn import_custom_libraries_json(
    app_handle: AppHandle,
    input: ImportCustomLibrariesJsonInput,
) -> Result<ImportCustomLibrariesJsonResult, PressInsertError> {
    crate::database::blocking::run_storage_task(move || {
        import_custom_libraries_json_sync(app_handle, input)
    })
    .await
}
