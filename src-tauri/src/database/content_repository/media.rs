//! Media file path management for content records.
//!
//! This module handles collecting, validating, relocating, and cleaning up
//! media file paths (file_path, thumbnails) associated with content.

use crate::database::*;
use crate::error::PressInsertError;
use std::path::PathBuf;

pub(super) fn insert_non_empty_path(set: &mut HashSet<String>, path: &Option<String>) {
    if let Some(p) = path {
        if !p.trim().is_empty() {
            set.insert(p.clone());
        }
    }
}

pub(super) fn collect_content_file_paths(content: &Content) -> HashSet<String> {
    let mut paths = HashSet::new();
    insert_non_empty_path(&mut paths, &content.file_path);
    insert_non_empty_path(&mut paths, &content.thumbnail_path);

    paths
}

// ponytail: was pub(super) + _app_data_dir param (never used) + returned canonical path (callers discarded it)
fn validate_media_path(path: &str) -> Result<(), PressInsertError> {
    let path = path.trim();
    if path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "Media path is empty".to_string(),
        });
    }

    let canonical_path = fs::canonicalize(path)?;
    if !fs::metadata(&canonical_path)?.is_file() {
        return Err(PressInsertError::Validation {
            message: "Path is not a file".to_string(),
        });
    }
    Ok(())
}

/// Validate media paths (file_path / thumbnail_path) for a content type.
/// Shared by create (via `validate_content_media_paths`) and update (via
/// `update_content_with_image_cleanup`).
pub(super) fn validate_media_paths_for_type(
    content_type: ContentType,
    file_path: &Option<String>,
    thumbnail_path: &Option<String>,
) -> Result<(), PressInsertError> {
    let path = match content_type {
        ContentType::File => file_path,
        ContentType::Url => thumbnail_path,
        _ => return Ok(()),
    };
    if let Some(path) = path {
        validate_media_path(path)?;
    }
    Ok(())
}

pub(super) fn validate_content_media_paths(
    input: &CreateContentInput,
) -> Result<(), PressInsertError> {
    match ContentType::from_str(&input.content_type) {
        Ok(ct) => validate_media_paths_for_type(ct, &input.file_path, &input.thumbnail_path),
        // Invalid type caught later by create_content
        Err(_) => Ok(()),
    }
}

pub(super) fn media_dir_name_for_library_type(
    library_type: crate::database::LibraryType,
) -> Option<&'static str> {
    match library_type {
        crate::database::LibraryType::Clipboard => Some(CLIPBOARD_FILES_DIR_NAME),
        crate::database::LibraryType::Custom => Some(CONTENT_FILES_DIR_NAME),
    }
}

pub(super) enum MediaRelocationRollbackAction {
    DeleteCopiedPath {
        copied_path: PathBuf,
    },
    RestoreMovedPath {
        original_path: PathBuf,
        moved_path: PathBuf,
    },
}

pub(super) fn relocate_moved_content_media_path(
    db: &Database,
    original_path: &Option<String>,
    moving_content_id: i64,
    source_library_type: crate::database::LibraryType,
    target_library_type: crate::database::LibraryType,
    app_data_dir: &Path,
    rollback_actions: &mut Vec<MediaRelocationRollbackAction>,
) -> Result<Option<String>, String> {
    let Some(raw_path) = original_path.as_deref() else {
        return Ok(None);
    };
    if raw_path.trim().is_empty() {
        return Ok(original_path.clone());
    }

    let canonical_source_path = match fs::canonicalize(raw_path) {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(original_path.clone()),
        Err(err) => {
            return Err(format!(
                "Failed to resolve media path '{}' before library move: {}",
                raw_path, err
            ));
        }
    };

    // Check if the file is within the app data directory
    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    let is_within_app_data = canonical_source_path.starts_with(&canonical_app_data_dir);

    // If file is outside app data directory (user's original file), just keep the path
    if !is_within_app_data {
        return Ok(original_path.clone());
    }

    // File is within app data directory (e.g., clipboard-pasted media), relocate it
    let Some(source_dir_name) = media_dir_name_for_library_type(source_library_type) else {
        return Ok(original_path.clone());
    };
    let Some(target_dir_name) = media_dir_name_for_library_type(target_library_type) else {
        return Ok(original_path.clone());
    };
    if source_dir_name == target_dir_name {
        return Ok(original_path.clone());
    }

    let expected_source_dir = canonical_app_data_dir.join(source_dir_name);
    if !canonical_source_path.starts_with(&expected_source_dir) {
        return Ok(original_path.clone());
    }

    let target_dir = app_data_dir.join(target_dir_name);
    fs::create_dir_all(&target_dir).map_err(|err| {
        format!(
            "Failed to create target media directory '{}' during library move: {}",
            target_dir.display(),
            err
        )
    })?;

    let destination_path = build_unique_destination_path(&target_dir, &canonical_source_path);
    let has_other_references = db
        .has_references_to_file_path_except_content(&canonical_source_path, Some(moving_content_id))
        .map_err(|e| e.to_string())?;

    if has_other_references {
        fs::copy(&canonical_source_path, &destination_path).map_err(|err| {
            format!(
                "Failed to copy shared media '{}' to '{}' during library move: {}",
                canonical_source_path.display(),
                destination_path.display(),
                err
            )
        })?;
        rollback_actions.push(MediaRelocationRollbackAction::DeleteCopiedPath {
            copied_path: destination_path.clone(),
        });
    } else {
        move_file_with_fallback(&canonical_source_path, &destination_path)?;
        rollback_actions.push(MediaRelocationRollbackAction::RestoreMovedPath {
            original_path: canonical_source_path,
            moved_path: destination_path.clone(),
        });
    }

    Ok(Some(destination_path.to_string_lossy().to_string()))
}

pub(super) fn build_unique_destination_path(target_dir: &Path, source_path: &Path) -> PathBuf {
    let file_name = source_path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| format!("moved_{}", chrono::Utc::now().timestamp_millis()));
    let file_path = Path::new(&file_name);
    let stem = file_path
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "moved".to_string());
    let extension = file_path
        .extension()
        .map(|value| value.to_string_lossy().to_string());

    let mut counter: u64 = 0;
    loop {
        let candidate_name = if counter == 0 {
            file_name.clone()
        } else if let Some(ext) = extension.as_deref() {
            format!("{}_{}.{}", stem, counter, ext)
        } else {
            format!("{}_{}", stem, counter)
        };

        let candidate_path = target_dir.join(candidate_name);
        if !candidate_path.exists() {
            return candidate_path;
        }
        counter += 1;
    }
}

pub(super) fn move_file_with_fallback(
    source_path: &Path,
    destination_path: &Path,
) -> Result<(), String> {
    match fs::rename(source_path, destination_path) {
        Ok(()) => Ok(()),
        Err(rename_error) => {
            fs::copy(source_path, destination_path).map_err(|copy_error| {
                format!(
                    "Failed to move media '{}' to '{}': rename error: {}, copy fallback error: {}",
                    source_path.display(),
                    destination_path.display(),
                    rename_error,
                    copy_error
                )
            })?;
            fs::remove_file(source_path).map_err(|remove_error| {
                let _ = fs::remove_file(destination_path);
                format!(
                    "Failed to remove source media '{}' after copy fallback while moving to '{}': {}",
                    source_path.display(),
                    destination_path.display(),
                    remove_error
                )
            })?;
            Ok(())
        }
    }
}

pub(super) fn rollback_media_relocation(actions: &[MediaRelocationRollbackAction]) {
    for action in actions.iter().rev() {
        match action {
            MediaRelocationRollbackAction::DeleteCopiedPath { copied_path } => {
                if let Err(err) = fs::remove_file(copied_path) {
                    if err.kind() != std::io::ErrorKind::NotFound {
                        tracing::error!(
                            path = %copied_path.display(),
                            error = %err,
                            "Failed to rollback copied media"
                        );
                    }
                }
            }
            MediaRelocationRollbackAction::RestoreMovedPath {
                original_path,
                moved_path,
            } => {
                if !moved_path.exists() {
                    continue;
                }
                if let Some(parent_dir) = original_path.parent() {
                    if let Err(err) = fs::create_dir_all(parent_dir) {
                        tracing::error!(
                            path = %parent_dir.display(),
                            error = %err,
                            "Failed to recreate rollback directory"
                        );
                        continue;
                    }
                }
                if let Err(err) = move_file_with_fallback(moved_path, original_path) {
                    tracing::error!(
                        from = %moved_path.display(),
                        to = %original_path.display(),
                        error = %err,
                        "Failed to rollback moved media"
                    );
                }
            }
        }
    }
}

pub(in crate::database) fn remove_content_file_if_unreferenced(
    db: &Database,
    file_path: &str,
    app_data_dir: &Path,
) -> Result<(), String> {
    let raw_path = file_path.trim();
    if raw_path.is_empty() {
        return Ok(());
    }

    let canonical_file_path = match fs::canonicalize(raw_path) {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => {
            return Err(format!(
                "Failed to resolve file path '{}': {}",
                raw_path, err
            ));
        }
    };

    // Only delete files that are within the app data directory
    // (i.e., files that were copied by the app, not user's original files)
    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if !canonical_file_path.starts_with(&canonical_app_data_dir) {
        // File is outside app data directory, don't delete it
        return Ok(());
    }

    if db
        .has_references_to_file_path_except_content(&canonical_file_path, None)
        .map_err(|e| e.to_string())?
    {
        return Ok(());
    }

    match fs::remove_file(&canonical_file_path) {
        Ok(_) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!(
            "Failed to remove unreferenced content file '{}': {}",
            canonical_file_path.display(),
            err
        )),
    }
}

impl Database {
    pub(super) fn has_references_to_file_path_except_content(
        &self,
        target_path: &Path,
        excluded_content_id: Option<i64>,
    ) -> SqliteResult<bool> {
        let target_key = crate::file_utils::normalize_path_key(target_path);

        let mut stmt = self.conn.prepare(
            "SELECT id, file_path, thumbnail_path
             FROM contents
             WHERE file_path IS NOT NULL OR thumbnail_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        })?;

        for row in rows {
            let (content_id, file_path, thumbnail_path) = row?;
            if excluded_content_id.is_some_and(|id| id == content_id) {
                continue;
            }
            if Self::path_matches(&target_key, &file_path)
                || Self::path_matches(&target_key, &thumbnail_path)
            {
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn path_matches(target_key: &str, path_option: &Option<String>) -> bool {
        path_option.as_deref().is_some_and(|value| {
            crate::file_utils::normalize_path_key(Path::new(value)) == target_key
        })
    }

    pub(in crate::database) fn collect_library_file_paths(
        &self,
        library_id: i64,
    ) -> SqliteResult<HashSet<String>> {
        let mut paths = HashSet::new();
        let mut stmt = self.conn.prepare(
            "SELECT file_path, thumbnail_path
             FROM contents
             WHERE library_id = ?1
               AND (file_path IS NOT NULL OR thumbnail_path IS NOT NULL)",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })?;

        for row in rows {
            let (file_path, thumbnail_path) = row?;
            insert_non_empty_path(&mut paths, &file_path);
            insert_non_empty_path(&mut paths, &thumbnail_path);
        }

        Ok(paths)
    }

    pub(in crate::database) fn cleanup_candidate_file_paths(
        &self,
        target_id: i64,
        operation: &str,
        candidate_paths: HashSet<String>,
        app_data_dir: &Path,
    ) {
        for path in candidate_paths {
            if let Err(err) = remove_content_file_if_unreferenced(self, &path, app_data_dir) {
                tracing::error!(
                    operation = operation,
                    content_id = target_id,
                    error = %err,
                    "Failed to cleanup file"
                );
            }
        }
    }

    /// Remove a file if no content record references it.
    ///
    /// Intended for service-layer callers that need to clean up an orphaned
    /// file (e.g. a clipboard file written to disk before a dedup check
    /// discovered an existing record with a different path).
    pub(crate) fn cleanup_unreferenced_file(&self, file_path: &str, app_data_dir: &Path) {
        if let Err(err) = remove_content_file_if_unreferenced(self, file_path, app_data_dir) {
            tracing::error!(
                operation = "cleanup_unreferenced_file",
                error = %err,
                "Failed to cleanup file"
            );
        }
    }

}
