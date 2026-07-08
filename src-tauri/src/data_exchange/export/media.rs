use std::fs;
use std::path::Path;

use super::super::{
    hash_hex, ExportMediaAsset, ExportMediaAssetResolution, MissingImagePolicy, MAX_EXPORT_WARNINGS,
};
use crate::file_utils::infer_mime;

pub(in crate::data_exchange) fn push_export_warning(warnings: &mut Vec<String>, warning: String) {
    if warnings.len() < MAX_EXPORT_WARNINGS {
        warnings.push(warning);
        if warnings.len() == MAX_EXPORT_WARNINGS {
            warnings.push(format!(
                "Warning list was truncated at {} items",
                MAX_EXPORT_WARNINGS
            ));
        }
    }
}

pub(in crate::data_exchange) fn validate_export_media_path(
    path: &str,
    _app_data_dir: &Path,
) -> Result<String, String> {
    let media_path = Path::new(path);
    if !media_path.is_absolute() {
        return Err("Media path must be absolute".to_string());
    }
    let file_name = media_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("Media path '{}' has no file name", path))?;
    if file_name.trim().is_empty() {
        return Err(format!("Media path '{}' has an empty file name", path));
    }

    if !media_path.exists() {
        return Err(format!("Media file '{}' does not exist", path));
    }

    Ok(path.to_string())
}

pub(in crate::data_exchange) fn resolve_export_media_asset(
    library_name: &str,
    rapid_id: i64,
    media_kind: &str,
    media_path: Option<&str>,
    max_bytes: usize,
    policy: MissingImagePolicy,
    app_data_dir: &Path,
) -> Result<ExportMediaAssetResolution, String> {
    let path = match media_path {
        Some(value) if !value.trim().is_empty() => value,
        _ => {
            let warning = format!(
                "Skipped {} content {} in library '{}': {} path is missing",
                media_kind, rapid_id, library_name, media_kind
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
            };
        }
    };

    // Defense-in-depth: validate path is within allowed media directories
    if let Err(error) = validate_export_media_path(path, app_data_dir) {
        let warning = format!(
            "Skipped {} content {} in library '{}': path validation failed for '{}': {}",
            media_kind, rapid_id, library_name, path, error
        );
        return match policy {
            MissingImagePolicy::Strict => Err(warning),
            MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
        };
    }

    let bytes = match fs::read(path) {
        Ok(value) => value,
        Err(error) => {
            let warning = format!(
                "Skipped {} content {} in library '{}': failed to read '{}': {}",
                media_kind, rapid_id, library_name, path, error
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
            };
        }
    };

    if bytes.len() > max_bytes {
        let warning = format!(
            "Skipped {} content {} in library '{}': '{}' exceeds max size ({} bytes)",
            media_kind, rapid_id, library_name, path, max_bytes
        );
        return match policy {
            MissingImagePolicy::Strict => Err(warning),
            MissingImagePolicy::BestEffort => Ok(ExportMediaAssetResolution::Skip(warning)),
        };
    }

    Ok(ExportMediaAssetResolution::Include(ExportMediaAsset {
        sha256: hash_hex(&bytes),
        bytes,
        mime: infer_mime(path),
        original_path: path.to_string(),
    }))
}
