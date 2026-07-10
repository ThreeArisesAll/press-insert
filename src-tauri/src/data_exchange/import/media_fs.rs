use chrono::Utc;
use rusqlite::{Connection, Transaction};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::file_utils::{ext_from_mime, normalize_path_key};

use super::super::{NormalizedImage, IMPORTED_MEDIA_DIR_NAME};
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

    Some(candidate)
}

pub(in crate::data_exchange) fn collect_referenced_file_paths(
    conn: &Connection,
) -> Result<HashSet<String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT file_path, thumbnail_path
             FROM contents
             WHERE file_path IS NOT NULL OR thumbnail_path IS NOT NULL",
        )
        .context("Failed to prepare file path query")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })
        .context("Failed to query file paths")?;

    let mut referenced = HashSet::new();
    for row in rows {
        let (file_path, thumbnail_path) = row.context("Failed to read file path row")?;
        if let Some(path) = file_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
        if let Some(path) = thumbnail_path {
            referenced.insert(normalize_path_key(Path::new(&path)));
        }
    }

    Ok(referenced)
}

pub(in crate::data_exchange) fn collect_custom_library_file_paths(
    tx: &Transaction<'_>,
) -> Result<HashSet<String>, String> {
    let mut stmt = tx
        .prepare(
            "SELECT c.file_path, c.thumbnail_path
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'
               AND (c.file_path IS NOT NULL OR c.thumbnail_path IS NOT NULL)",
        )
        .context("Failed to prepare custom file path query")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })
        .context("Failed to query custom file paths")?;

    let mut paths = HashSet::new();
    for row in rows {
        let (file_path, thumbnail_path) = row.context("Failed to read custom file path row")?;
        if let Some(path) = file_path {
            paths.insert(path);
        }
        if let Some(path) = thumbnail_path {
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
    let referenced_paths = collect_referenced_file_paths(conn)?;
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
    let referenced_paths = collect_referenced_file_paths(conn)?;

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

pub(in crate::data_exchange) fn write_import_image(
    image_dir: &Path,
    image: &NormalizedImage,
    cached_paths: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
) -> Result<String, String> {
    if let Some(cached) = cached_paths.get(&image.sha256) {
        return Ok(cached.clone());
    }

    // Try restore to original path; fall back to imported_media on any failure
    let target_path = image
        .restore_path
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .and_then(|restore_path| {
            let resolved = resolve_allowed_restore_path(restore_path)?;
            if let Some(parent) = resolved.parent().filter(|p| !p.as_os_str().is_empty()) {
                if let Err(e) = fs::create_dir_all(parent) {
                    tracing::warn!(
                        path = restore_path,
                        error = %e,
                        "Failed to create restore directory, falling back to imported_media"
                    );
                    return None;
                }
            }
            Some(resolved)
        })
        .unwrap_or_else(|| {
            let short_hash = &image.sha256[..16.min(image.sha256.len())];
            image_dir.join(format!(
                "imported_{}_{}.{}",
                Utc::now().timestamp_millis(),
                short_hash,
                ext_from_mime(image.mime.as_deref())
            ))
        });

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
