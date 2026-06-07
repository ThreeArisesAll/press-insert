use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use std::fs;
use std::path::Path;

use super::super::{
    hash_hex, ExportImage, ExportImageResolution, ExportMediaAsset, ExportMediaAssetResolution,
    MissingImagePolicy, MAX_AUDIO_BYTES, MAX_EXPORT_WARNINGS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES,
};
use crate::file_utils::{infer_mime, normalize_path_key};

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

pub(in crate::data_exchange) fn validate_export_media_path(path: &str, app_data_dir: &Path) -> Result<String, String> {
    let media_path = Path::new(path);
    if !media_path.is_absolute() {
        return Err("Media path must be absolute".to_string());
    }
    let parent = media_path.parent().ok_or_else(|| {
        format!("Media path '{}' has no parent directory", path)
    })?;
    let file_name = media_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("Media path '{}' has no file name", path))?;
    if file_name.trim().is_empty() {
        return Err(format!("Media path '{}' has an empty file name", path));
    }

    let allowed_dirs = [
        app_data_dir.join("content_images"),
        app_data_dir.join("content_videos"),
        app_data_dir.join("content_audios"),
        app_data_dir.join("clipboard_images"),
        app_data_dir.join("clipboard_videos"),
        app_data_dir.join("clipboard_audios"),
        app_data_dir.join("imported_media"),
    ];

    let parent_key = normalize_path_key(parent);
    if !allowed_dirs
        .iter()
        .any(|allowed| normalize_path_key(allowed) == parent_key)
    {
        return Err("Media path is outside allowed directories".to_string());
    }

    if !media_path.exists() {
        return Err(format!("Media file '{}' does not exist", path));
    }

    Ok(path.to_string())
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
