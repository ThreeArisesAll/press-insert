//! Media file path management for content records.
//!
//! This module handles collecting, validating, and cleaning up
//! media file paths (file_path, thumbnails) associated with content.

use crate::database::*;
use crate::error::PressInsertError;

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
/// `update_content_with_file_cleanup`).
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

    // Only delete files materialized by the app (e.g. clipboard-pasted
    // screenshots in clipboard_media_files/). User's original files are outside
    // app_data_dir and are never touched.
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
    /// file (e.g. a clipboard media file written to disk before a dedup check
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
