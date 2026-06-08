use chrono::Utc;
use rusqlite::{Connection, Transaction};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::file_utils::{ext_from_mime, normalize_path_key};

use super::super::{FileHashCache, NormalizedImage, IMPORTED_MEDIA_DIR_NAME};
use crate::ErrorContext;

pub(in crate::data_exchange) fn cleanup_written_files(paths: &[PathBuf]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

pub(in crate::data_exchange) fn resolve_import_image_dir(
    app_handle: &AppHandle,
) -> Result<PathBuf, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to resolve app data directory")?;
    Ok(app_data_dir.join(IMPORTED_MEDIA_DIR_NAME))
}

pub(in crate::data_exchange) fn ensure_import_image_dir(
    app_handle: &AppHandle,
) -> Result<PathBuf, String> {
    let image_dir = resolve_import_image_dir(app_handle)?;
    fs::create_dir_all(&image_dir).context("Failed to create import image directory")?;
    Ok(image_dir)
}

pub(in crate::data_exchange) fn has_unsafe_path_components(path: &Path) -> bool {
    path.components()
        .any(|component| matches!(component, Component::ParentDir | Component::CurDir))
}

pub(in crate::data_exchange) fn resolve_allowed_restore_path(
    restore_path: &str,
    _fallback_dir: &Path,
) -> Option<PathBuf> {
    let trimmed = restore_path.trim();
    if trimmed.is_empty() {
        return None;
    }

    let candidate = PathBuf::from(trimmed);
    if !candidate.is_absolute() || has_unsafe_path_components(&candidate) {
        return None;
    }

    let file_name = candidate.file_name().and_then(|value| value.to_str())?;
    if file_name.trim().is_empty() {
        return None;
    }

    // Allow restoring to any absolute path
    // The caller will handle fallback if the directory doesn't exist
    Some(candidate)
}

pub(in crate::data_exchange) fn collect_referenced_image_paths(
    conn: &Connection,
) -> Result<HashSet<String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT image_path, video_path, audio_path
             FROM contents
             WHERE image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL",
        )
        .context("Failed to prepare image path query")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .context("Failed to query image paths")?;

    let mut referenced = HashSet::new();
    for row in rows {
        let (image_path, video_path, audio_path) = row.context("Failed to read image path row")?;
        if let Some(path) = image_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
        if let Some(path) = video_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
        if let Some(path) = audio_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
    }

    Ok(referenced)
}

pub(in crate::data_exchange) fn collect_custom_library_image_paths(
    tx: &Transaction<'_>,
) -> Result<HashSet<String>, String> {
    let mut stmt = tx
        .prepare(
            "SELECT c.image_path, c.video_path, c.audio_path
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'
               AND (c.image_path IS NOT NULL OR c.video_path IS NOT NULL OR c.audio_path IS NOT NULL)",
        )
        .context("Failed to prepare custom image path query")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })
        .context("Failed to query custom image paths")?;

    let mut paths = HashSet::new();
    for row in rows {
        let (image_path, video_path, audio_path) =
            row.context("Failed to read custom image path row")?;
        if let Some(path) = image_path {
            paths.insert(path);
        }
        if let Some(path) = video_path {
            paths.insert(path);
        }
        if let Some(path) = audio_path {
            paths.insert(path);
        }
    }

    Ok(paths)
}

pub(in crate::data_exchange) fn remove_unreferenced_files(
    image_dir: &Path,
    referenced_paths: &HashSet<String>,
) -> Result<(), String> {
    if !image_dir.exists() {
        return Ok(());
    }

    let entries = fs::read_dir(image_dir).context("Failed to read import image directory")?;
    for entry in entries {
        let entry = entry.context("Failed to enumerate import image directory")?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }

        let key = normalize_path_key(&path);
        if referenced_paths.contains(&key) {
            continue;
        }

        fs::remove_file(&path).map_err(|e| {
            format!(
                "Failed to remove orphaned imported image '{}': {}",
                path.display(),
                e
            )
        })?;
    }

    Ok(())
}

pub(in crate::data_exchange) fn cleanup_unreferenced_imported_images(
    app_handle: &AppHandle,
    conn: &Connection,
) -> Result<(), String> {
    let image_dir = resolve_import_image_dir(app_handle)?;
    let referenced_paths = collect_referenced_image_paths(conn)?;
    remove_unreferenced_files(&image_dir, &referenced_paths)
}

pub(in crate::data_exchange) fn cleanup_candidate_imported_images(
    app_handle: &AppHandle,
    conn: &Connection,
    candidate_paths: &HashSet<String>,
) -> Result<(), String> {
    if candidate_paths.is_empty() {
        return Ok(());
    }

    let image_dir = resolve_import_image_dir(app_handle)?;
    let image_dir_normalized = normalize_path_key(&image_dir);
    let image_dir_prefix = if image_dir_normalized.ends_with(std::path::MAIN_SEPARATOR) {
        image_dir_normalized.clone()
    } else {
        format!("{}{}", image_dir_normalized, std::path::MAIN_SEPARATOR)
    };
    let referenced_paths = collect_referenced_image_paths(conn)?;

    for candidate_path in candidate_paths {
        let path = Path::new(candidate_path);
        let normalized = normalize_path_key(path);
        if normalized != image_dir_normalized && !normalized.starts_with(&image_dir_prefix) {
            continue;
        }
        if referenced_paths.contains(&normalized) {
            continue;
        }
        if !path.exists() || !path.is_file() {
            continue;
        }

        fs::remove_file(path).map_err(|e| {
            format!(
                "Failed to remove stale imported image '{}': {}",
                path.display(),
                e
            )
        })?;
    }

    Ok(())
}

pub(in crate::data_exchange) fn should_reuse_existing_image_path(
    hash_cache: &mut FileHashCache,
    path: &str,
    expected_sha256: &str,
) -> bool {
    match hash_cache.get_or_compute(path) {
        Some(hash) => hash == expected_sha256,
        None => false,
    }
}

pub(in crate::data_exchange) fn should_reuse_existing_path_for_import_media(
    hash_cache: &mut FileHashCache,
    existing_path: &str,
    media: &NormalizedImage,
    fallback_dir: &Path,
) -> bool {
    if let Some(restore_path) = media
        .restore_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
    {
        let Some(allowed_restore_path) = resolve_allowed_restore_path(restore_path, fallback_dir)
        else {
            return false;
        };
        let existing_normalized = normalize_path_key(Path::new(existing_path));
        let restore_normalized = normalize_path_key(&allowed_restore_path);
        if existing_normalized != restore_normalized {
            return false;
        }
    }
    should_reuse_existing_image_path(hash_cache, existing_path, &media.sha256)
}

pub(in crate::data_exchange) fn write_import_image(
    image_dir: &Path,
    image: &NormalizedImage,
    cached_paths: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
) -> Result<String, String> {
    if let Some(cached) = cached_paths.get(&image.sha256) {
        return Ok(cached.clone());
    }

    let mut target_path: Option<PathBuf> = None;
    if let Some(restore_path) = image
        .restore_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
    {
        if let Some(resolved) = resolve_allowed_restore_path(restore_path, image_dir) {
            // Try to use the restored path, but fall back to imported_media if we can't create the directory
            if let Some(parent) = resolved.parent() {
                if !parent.as_os_str().is_empty() {
                    match fs::create_dir_all(parent) {
                        Ok(_) => target_path = Some(resolved),
                        Err(e) => {
                            tracing::warn!(
                                path = restore_path,
                                error = %e,
                                "Failed to create restore directory, falling back to imported_media"
                            );
                        }
                    }
                } else {
                    target_path = Some(resolved);
                }
            } else {
                target_path = Some(resolved);
            }
        } else {
            tracing::warn!(
                path = restore_path,
                fallback = %image_dir.display(),
                "Invalid restore path, falling back to imported_media"
            );
        }
    }

    let target_path = if let Some(path) = target_path {
        path
    } else {
        let short_hash = &image.sha256[..16.min(image.sha256.len())];
        let file_name = format!(
            "imported_{}_{}.{}",
            Utc::now().timestamp_millis(),
            short_hash,
            ext_from_mime(image.mime.as_deref())
        );
        image_dir.join(file_name)
    };

    if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed to create restore directory '{}' for imported media: {}",
                    parent.display(),
                    e
                )
            })?;
        }
    }

    fs::write(&target_path, &image.bytes).map_err(|e| {
        format!(
            "Failed to write imported media file '{}': {}",
            target_path.display(),
            e
        )
    })?;
    written_files.push(target_path.clone());

    let final_path = target_path.to_string_lossy().to_string();
    cached_paths.insert(image.sha256.clone(), final_path.clone());
    Ok(final_path)
}
