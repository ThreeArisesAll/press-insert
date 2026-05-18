use chrono::Utc;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::path::PathBuf;

pub(in crate::data_exchange) fn write_json_field<W: Write, T: Serialize>(
    writer: &mut W,
    first_field: &mut bool,
    key: &str,
    value: &T,
) -> Result<(), String> {
    if !*first_field {
        writer
            .write_all(b",")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;
    }
    *first_field = false;
    serde_json::to_writer(&mut *writer, key)
        .map_err(|e| format!("Failed to serialize export JSON key: {}", e))?;
    writer
        .write_all(b":")
        .map_err(|e| format!("Failed to write export JSON: {}", e))?;
    serde_json::to_writer(&mut *writer, value)
        .map_err(|e| format!("Failed to serialize export JSON value: {}", e))?;
    Ok(())
}

pub(in crate::data_exchange) fn ensure_export_parent_dir(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed to create export directory '{}': {}",
                    parent.display(),
                    e
                )
            })?;
        }
    }
    Ok(())
}

pub(in crate::data_exchange) fn build_temp_export_path(path: &Path) -> PathBuf {
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("press-insert-export.zip");
    path.with_file_name(format!("{}.tmp", file_name))
}

pub(in crate::data_exchange) fn resolve_export_output_file_name(output_path: &Path) -> String {
    output_path
        .file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.to_string())
        .unwrap_or_else(build_export_file_name)
}

pub(in crate::data_exchange) fn ensure_zip_output_path(path: &Path) -> PathBuf {
    let is_zip = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("zip"))
        .unwrap_or(false);
    if is_zip {
        return path.to_path_buf();
    }

    let mut normalized = path.to_path_buf();
    normalized.set_extension("zip");
    normalized
}

pub(in crate::data_exchange) fn write_export_json_atomic(
    path: &Path,
    json_data: &str,
) -> Result<(), String> {
    ensure_export_parent_dir(path)?;
    let temp_path = build_temp_export_path(path);
    fs::write(&temp_path, json_data.as_bytes()).map_err(|e| {
        format!(
            "Failed to write temporary export file '{}': {}",
            temp_path.display(),
            e
        )
    })?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| {
            format!(
                "Failed to replace existing export file '{}': {}",
                path.display(),
                e
            )
        })?;
    }
    fs::rename(&temp_path, path).map_err(|e| {
        format!(
            "Failed to finalize export file '{}' -> '{}': {}",
            temp_path.display(),
            path.display(),
            e
        )
    })?;
    Ok(())
}

pub(in crate::data_exchange) fn build_export_file_name() -> String {
    format!(
        "press-insert-custom-libraries-{}.zip",
        Utc::now().format("%Y%m%d-%H%M%S")
    )
}
