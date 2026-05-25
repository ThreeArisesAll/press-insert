use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use std::fs;
use std::path::Path;

use super::super::{
    hash_hex, ExportImage, ExportImageResolution, ExportMediaAsset, ExportMediaAssetResolution,
    MissingImagePolicy, MAX_AUDIO_BYTES, MAX_EXPORT_WARNINGS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES,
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

fn validate_export_media_path(path: &str, app_data_dir: &Path) -> Result<String, String> {
    let canonical_path =
        fs::canonicalize(path).map_err(|e| format!("Failed to resolve media path: {}", e))?;
    let canonical_app_data =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());

    let allowed_dirs = [
        canonical_app_data.join("content_images"),
        canonical_app_data.join("content_videos"),
        canonical_app_data.join("content_audios"),
        canonical_app_data.join("clipboard_images"),
        canonical_app_data.join("clipboard_videos"),
        canonical_app_data.join("clipboard_audios"),
        canonical_app_data.join("imported_media"),
    ];

    if !allowed_dirs
        .iter()
        .any(|dir| canonical_path.starts_with(dir))
    {
        return Err("Media path is outside allowed directories".to_string());
    }

    Ok(canonical_path.to_string_lossy().to_string())
}

pub(in crate::data_exchange) fn resolve_export_media_content(
    library_name: &str,
    rapid_id: i64,
    media_kind: &str,
    media_path: Option<&str>,
    max_bytes: usize,
    policy: MissingImagePolicy,
    app_data_dir: &Path,
) -> Result<ExportImageResolution, String> {
    let path = match media_path {
        Some(value) if !value.trim().is_empty() => value,
        _ => {
            let warning = format!(
                "Skipped {} content {} in library '{}': {} path is missing",
                media_kind, rapid_id, library_name, media_kind
            );
            return match policy {
                MissingImagePolicy::Strict => Err(warning),
                MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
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
            MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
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
                MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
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
            MissingImagePolicy::BestEffort => Ok(ExportImageResolution::Skip(warning)),
        };
    }

    Ok(ExportImageResolution::Include(ExportImage {
        base64: Some(BASE64_ENGINE.encode(bytes.as_slice())),
        file: None,
        mime: infer_mime(path),
        sha256: Some(hash_hex(&bytes)),
        original_path: Some(path.to_string()),
    }))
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

pub(in crate::data_exchange) fn resolve_export_image_content(
    library_name: &str,
    rapid_id: i64,
    image_path: Option<&str>,
    policy: MissingImagePolicy,
    app_data_dir: &Path,
) -> Result<ExportImageResolution, String> {
    resolve_export_media_content(
        library_name,
        rapid_id,
        "image",
        image_path,
        MAX_IMAGE_BYTES,
        policy,
        app_data_dir,
    )
}

pub(in crate::data_exchange) fn resolve_export_video_content(
    library_name: &str,
    rapid_id: i64,
    video_path: Option<&str>,
    policy: MissingImagePolicy,
    app_data_dir: &Path,
) -> Result<ExportImageResolution, String> {
    resolve_export_media_content(
        library_name,
        rapid_id,
        "video",
        video_path,
        MAX_VIDEO_BYTES,
        policy,
        app_data_dir,
    )
}

pub(in crate::data_exchange) fn resolve_export_audio_content(
    library_name: &str,
    rapid_id: i64,
    audio_path: Option<&str>,
    policy: MissingImagePolicy,
    app_data_dir: &Path,
) -> Result<ExportImageResolution, String> {
    resolve_export_media_content(
        library_name,
        rapid_id,
        "audio",
        audio_path,
        MAX_AUDIO_BYTES,
        policy,
        app_data_dir,
    )
}
