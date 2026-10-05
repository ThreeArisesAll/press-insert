use rusqlite::{Connection, Transaction};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::file_utils::{ext_from_mime, normalize_path_key};

use super::super::{NormalizedMedia, IMPORTED_MEDIA_FILES_DIR_NAME};
use crate::ErrorContext;

pub(in crate::data_exchange) fn cleanup_written_files(conn: &Connection, paths: &[PathBuf]) {
    for path in paths {
        if let Err(error) = fs::remove_file(path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                if let Err(queue_error) =
                    crate::database::content_repository::media::queue_media_cleanup(
                        conn,
                        [path.to_string_lossy().into_owned()],
                    )
                {
                    tracing::error!(error = %queue_error, "Failed to retain rollback media cleanup candidate");
                }
                tracing::warn!(error = %error, "Rollback media cleanup remains pending");
            }
        }
    }
}

pub(in crate::data_exchange) fn resolve_import_media_dir(
    app_handle: &AppHandle,
) -> Result<PathBuf, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to resolve app data directory")?;
    Ok(app_data_dir.join(IMPORTED_MEDIA_FILES_DIR_NAME))
}

pub(in crate::data_exchange) fn ensure_import_media_dir(
    app_handle: &AppHandle,
) -> Result<PathBuf, String> {
    let media_dir = resolve_import_media_dir(app_handle)?;
    fs::create_dir_all(&media_dir).context("Failed to create import media directory")?;
    Ok(media_dir)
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
    media_dir: &Path,
    referenced_paths: &HashSet<String>,
) -> Result<(), String> {
    if !media_dir.exists() {
        return Ok(());
    }

    let entries = fs::read_dir(media_dir).context("Failed to read import media directory")?;
    for entry in entries {
        let entry = entry.context("Failed to enumerate import media directory")?;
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
                "Failed to remove orphaned imported media '{}': {}",
                path.display(),
                e
            )
        })?;
    }

    Ok(())
}

pub(in crate::data_exchange) fn cleanup_unreferenced_imported_media_files(
    app_handle: &AppHandle,
    conn: &Connection,
) -> Result<(), String> {
    let media_dir = resolve_import_media_dir(app_handle)?;
    let referenced_paths = collect_referenced_file_paths(conn)?;
    let result = remove_unreferenced_files(&media_dir, &referenced_paths);
    if result.is_err() {
        let paths = fs::read_dir(&media_dir)
            .context("Failed to retain orphaned media paths")?
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path().to_string_lossy().into_owned());
        crate::database::content_repository::media::queue_media_cleanup(conn, paths)
            .context("Failed to retain media cleanup candidates")?;
    }
    result
}

pub(in crate::data_exchange) fn cleanup_candidate_imported_media_files(
    app_handle: &AppHandle,
    conn: &Connection,
    candidate_paths: &HashSet<String>,
) -> Result<(), String> {
    if candidate_paths.is_empty() {
        return Ok(());
    }

    let media_dir = resolve_import_media_dir(app_handle)?;
    let media_dir_normalized = normalize_path_key(&media_dir);
    let media_dir_prefix = if media_dir_normalized.ends_with(std::path::MAIN_SEPARATOR) {
        media_dir_normalized.clone()
    } else {
        format!("{}{}", media_dir_normalized, std::path::MAIN_SEPARATOR)
    };
    let referenced_paths = collect_referenced_file_paths(conn)?;

    for candidate_path in candidate_paths {
        let path = Path::new(candidate_path);
        let normalized = normalize_path_key(path);
        if normalized != media_dir_normalized && !normalized.starts_with(&media_dir_prefix) {
            continue;
        }
        if referenced_paths.contains(&normalized) {
            continue;
        }
        if !path.exists() || !path.is_file() {
            continue;
        }

        crate::database::content_repository::media::queue_media_cleanup(
            conn,
            [candidate_path.clone()],
        )
        .context("Failed to retain media cleanup candidate")?;
        fs::remove_file(path).map_err(|e| {
            format!(
                "Failed to remove stale imported media '{}': {}",
                path.display(),
                e
            )
        })?;
    }

    Ok(())
}

pub(in crate::data_exchange) fn write_import_media(
    media_dir: &Path,
    media: &NormalizedMedia,
    cached_paths: &mut HashMap<String, String>,
    written_files: &mut Vec<PathBuf>,
) -> Result<String, String> {
    if let Some(cached) = cached_paths.get(&media.sha256) {
        return Ok(cached.clone());
    }

    let target_path = media_dir.join(format!(
        "imported_{}.{}",
        uuid::Uuid::new_v4(),
        ext_from_mime(media.mime.as_deref())
    ));
    use std::io::Write;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target_path)
        .map_err(|error| format!("Failed to create imported media: {error}"))?;
    // Track partial files too, so a transaction failure can clean this job's
    // files without ever deleting an earlier import's published asset.
    written_files.push(target_path.clone());
    file.write_all(&media.bytes)
        .map_err(|error| format!("Failed to write imported media: {error}"))?;

    let final_path = target_path.to_string_lossy().to_string();
    cached_paths.insert(media.sha256.clone(), final_path.clone());
    Ok(final_path)
}
