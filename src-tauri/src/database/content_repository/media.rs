//! Media file path management for content records.
//!
//! This module handles collecting, validating, relocating, and cleaning up
//! media file paths (images, videos, audio, thumbnails) associated with content.

use crate::database::*;
use std::path::PathBuf;
use crate::ErrorContext;

pub(super) fn insert_non_empty_path(set: &mut HashSet<String>, path: &Option<String>) {
    if let Some(p) = path {
        if !p.trim().is_empty() {
            set.insert(p.clone());
        }
    }
}

pub(super) fn collect_content_image_paths(content: &Content) -> HashSet<String> {
    let mut paths = HashSet::new();
    insert_non_empty_path(&mut paths, &content.image_path);
    insert_non_empty_path(&mut paths, &content.video_path);
    insert_non_empty_path(&mut paths, &content.audio_path);
    insert_non_empty_path(&mut paths, &content.thumbnail_path);

    paths
}

pub(super) fn validate_media_path(path: &str, app_data_dir: &Path) -> Result<String, String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("Media path is empty".to_string());
    }

    let canonical_path =
        fs::canonicalize(path).context("Failed to resolve media path")?;
    let canonical_app_data =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());

    if !crate::database::media_store::is_allowed_content_image_path(&canonical_path, &canonical_app_data) {
        return Err("Media path is outside allowed directories".to_string());
    }

    Ok(canonical_path.to_string_lossy().to_string())
}

pub(super) fn validate_content_media_paths(
    input: &CreateContentInput,
    app_data_dir: &Path,
) -> Result<(), String> {
    match ContentType::from_str(&input.content_type) {
        Ok(ContentType::Image) => {
            if let Some(ref path) = input.image_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        Ok(ContentType::Video) => {
            if let Some(ref path) = input.video_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        Ok(ContentType::Audio) => {
            if let Some(ref path) = input.audio_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        Ok(ContentType::Url) => {
            if let Some(ref path) = input.thumbnail_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        _ => {}
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub(super) enum MediaKind {
    Image,
    Video,
    Audio,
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

pub(super) fn media_dir_name_for_library_type(
    library_type: crate::database::LibraryType,
    media_kind: MediaKind,
) -> Option<&'static str> {
    match (library_type, media_kind) {
        (crate::database::LibraryType::Clipboard, MediaKind::Image) => Some("clipboard_images"),
        (crate::database::LibraryType::Clipboard, MediaKind::Video) => Some("clipboard_videos"),
        (crate::database::LibraryType::Clipboard, MediaKind::Audio) => Some("clipboard_audios"),
        (crate::database::LibraryType::Custom, MediaKind::Image) => Some(CONTENT_IMAGE_DIR_NAME),
        (crate::database::LibraryType::Custom, MediaKind::Video) => Some(CONTENT_VIDEO_DIR_NAME),
        (crate::database::LibraryType::Custom, MediaKind::Audio) => Some(CONTENT_AUDIO_DIR_NAME),
    }
}

pub(super) fn relocate_moved_content_media_path(
    db: &Database,
    original_path: &Option<String>,
    moving_content_id: i64,
    source_library_type: crate::database::LibraryType,
    target_library_type: crate::database::LibraryType,
    media_kind: MediaKind,
    app_data_dir: &Path,
    rollback_actions: &mut Vec<MediaRelocationRollbackAction>,
) -> Result<Option<String>, String> {
    let Some(raw_path) = original_path.as_deref() else {
        return Ok(None);
    };
    if raw_path.trim().is_empty() {
        return Ok(original_path.clone());
    }

    let Some(source_dir_name) = media_dir_name_for_library_type(source_library_type, media_kind)
    else {
        return Ok(original_path.clone());
    };
    let Some(target_dir_name) = media_dir_name_for_library_type(target_library_type, media_kind)
    else {
        return Ok(original_path.clone());
    };
    if source_dir_name == target_dir_name {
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

    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if !crate::database::media_store::is_allowed_content_image_path(
        &canonical_source_path,
        &canonical_app_data_dir,
    ) {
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
        .has_references_to_image_path_except_content(
            &canonical_source_path,
            Some(moving_content_id),
        )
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

pub(super) fn move_file_with_fallback(source_path: &Path, destination_path: &Path) -> Result<(), String> {
    match fs::rename(source_path, destination_path) {
        Ok(_) => Ok(()),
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

pub(in crate::database) fn remove_content_image_file_if_unreferenced(
    db: &Database,
    image_path: &str,
    app_data_dir: &Path,
) -> Result<(), String> {
    let raw_path = image_path.trim();
    if raw_path.is_empty() {
        return Ok(());
    }

    let canonical_image_path = match fs::canonicalize(raw_path) {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => {
            return Err(format!(
                "Failed to resolve image path '{}': {}",
                raw_path, err
            ));
        }
    };

    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if !crate::database::media_store::is_allowed_content_image_path(
        &canonical_image_path,
        &canonical_app_data_dir,
    ) {
        return Ok(());
    }

    if db
        .has_references_to_image_path(&canonical_image_path)
        .map_err(|e| e.to_string())?
    {
        return Ok(());
    }

    match fs::remove_file(&canonical_image_path) {
        Ok(_) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!(
            "Failed to remove unreferenced content image '{}': {}",
            canonical_image_path.display(),
            err
        )),
    }
}

impl Database {
    fn has_references_to_image_path(&self, target_path: &Path) -> SqliteResult<bool> {
        self.has_references_to_image_path_except_content(target_path, None)
    }

    fn has_references_to_image_path_except_content(
        &self,
        target_path: &Path,
        excluded_content_id: Option<i64>,
    ) -> SqliteResult<bool> {
        let target_key = crate::file_utils::normalize_path_key(target_path);

        let mut stmt = self.conn.prepare(
            "SELECT id, image_path, video_path, audio_path, thumbnail_path
             FROM contents
             WHERE image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR thumbnail_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })?;

        for row in rows {
            let (content_id, image_path, video_path, audio_path, thumbnail_path) = row?;
            if excluded_content_id.is_some_and(|id| id == content_id) {
                continue;
            }
            if Self::path_matches(&target_key, &image_path)
                || Self::path_matches(&target_key, &video_path)
                || Self::path_matches(&target_key, &audio_path)
                || Self::path_matches(&target_key, &thumbnail_path)
            {
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn path_matches(target_key: &str, path_option: &Option<String>) -> bool {
        path_option
            .as_deref()
            .map(|value| crate::file_utils::normalize_path_key(Path::new(value)) == target_key)
            .unwrap_or(false)
    }

    pub(in crate::database) fn collect_library_image_paths(
        &self,
        library_id: i64,
    ) -> SqliteResult<HashSet<String>> {
        let mut paths = HashSet::new();
        let mut stmt = self.conn.prepare(
            "SELECT image_path, video_path, audio_path, thumbnail_path
             FROM contents
             WHERE library_id = ?1
               AND (image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR thumbnail_path IS NOT NULL)",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;

        for row in rows {
            let (image_path, video_path, audio_path, thumbnail_path) = row?;
            insert_non_empty_path(&mut paths, &image_path);
            insert_non_empty_path(&mut paths, &video_path);
            insert_non_empty_path(&mut paths, &audio_path);
            insert_non_empty_path(&mut paths, &thumbnail_path);
        }

        Ok(paths)
    }

    pub(in crate::database) fn cleanup_candidate_image_paths(
        &self,
        target_id: i64,
        operation: &str,
        candidate_paths: HashSet<String>,
        app_data_dir: &Path,
    ) {
        for path in candidate_paths {
            if let Err(err) = remove_content_image_file_if_unreferenced(self, &path, app_data_dir) {
                tracing::error!(
                    operation = operation,
                    content_id = target_id,
                    error = %err,
                    "Failed to cleanup image file"
                );
            }
        }
    }

    /// Atomically replace a content's media file.
    ///
    /// This method combines file write, database update, and old file cleanup
    /// into a single SQLite transaction to prevent orphan files and data inconsistency.
    ///
    /// # Flow
    /// 1. Validate file size and media type
    /// 2. Write new file to a temporary location
    /// 3. Begin SQLite transaction (BEGIN IMMEDIATE)
    /// 4. Read old content and collect old media path
    /// 5. Update the database row with the new media path
    /// 6. Delete the old media file if it has no other references
    /// 7. Atomically rename the temp file to the final location
    /// 8. Commit the transaction
    ///
    /// On any failure after step 3, the transaction is rolled back and the temp
    /// file is cleaned up.
    pub fn replace_content_media(
        &self,
        content_id: i64,
        file_data: &[u8],
        file_name: Option<&str>,
        media_type: &str,
        app_data_dir: &Path,
    ) -> Result<String, String> {
        // 1. Determine media kind, directory name, size limit, and extension normalizer
        let (dir_name, max_bytes, kind_prefix, extension_fn): (
            &str,
            u64,
            &str,
            fn(Option<&str>) -> &'static str,
        ) = match media_type {
            "image" => (
                CONTENT_IMAGE_DIR_NAME,
                MAX_IMAGE_DATA_URL_FILE_BYTES,
                "content_",
                crate::file_utils::normalize_image_extension,
            ),
            "video" => (
                CONTENT_VIDEO_DIR_NAME,
                MAX_VIDEO_FILE_BYTES,
                "content_video_",
                crate::file_utils::normalize_video_extension,
            ),
            "audio" => (
                CONTENT_AUDIO_DIR_NAME,
                MAX_AUDIO_FILE_BYTES,
                "content_audio_",
                crate::file_utils::normalize_audio_extension,
            ),
            "thumbnail" => (
                PAGE_THUMBNAILS_DIR_NAME,
                MAX_IMAGE_DATA_URL_FILE_BYTES,
                "page_thumb_",
                crate::file_utils::normalize_image_extension,
            ),
            other => {
                return Err(format!(
                    "Invalid media_type '{}'. Supported: image, video, audio, thumbnail",
                    other
                ))
            }
        };

        // 2. Validate file size
        if file_data.is_empty() {
            return Err("File data is empty".to_string());
        }
        if file_data.len() as u64 > max_bytes {
            return Err(format!(
                "File data too large ({} bytes > {} bytes)",
                file_data.len(),
                max_bytes
            ));
        }

        // 3. Ensure the media directory exists
        let media_dir = app_data_dir.join(dir_name);
        fs::create_dir_all(&media_dir)
            .context(format!("Failed to create {} directory", dir_name))?;

        // 4. Generate filenames (temp + final)
        let extension = extension_fn(file_name);
        let final_filename =
            crate::database::media_store::build_content_media_filename(kind_prefix, extension);
        let final_path = media_dir.join(&final_filename);
        let temp_filename = format!(".tmp_{}", final_filename);
        let temp_path = media_dir.join(&temp_filename);

        // 5. Write new file to temporary location
        fs::write(&temp_path, file_data).map_err(|e| {
            format!(
                "Failed to write temporary file '{}': {}",
                temp_path.display(),
                e
            )
        })?;

        // Closure to clean up temp file on any failure
        let cleanup_temp = || {
            if temp_path.exists() {
                if let Err(e) = fs::remove_file(&temp_path) {
                    tracing::error!(
                        path = %temp_path.display(),
                        error = %e,
                        "Failed to clean up temp file"
                    );
                }
            }
        };

        // 6. Begin SQLite transaction with write lock
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| {
                cleanup_temp();
                format!("Failed to begin transaction: {}", e)
            })?;

        let operation_result: Result<String, String> = (|| {
            // 6a. Read old content to get the current media path
            let old_content = self
                .get_content(content_id)
                .context(format!("Failed to read content {}", content_id))?;

            let old_path: Option<String> = match media_type {
                "image" => old_content.image_path.clone(),
                "video" => old_content.video_path.clone(),
                "audio" => old_content.audio_path.clone(),
                "thumbnail" => old_content.thumbnail_path.clone(),
                _ => unreachable!(),
            };

            // 6b. Update the database row with the new path
            let final_path_str = final_path.to_string_lossy().to_string();
            let now = chrono::Utc::now().timestamp();

            match media_type {
                "image" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET image_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .context("Failed to update content image_path")?;
                }
                "video" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET video_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .context("Failed to update content video_path")?;
                }
                "audio" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET audio_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .context("Failed to update content audio_path")?;
                }
                "thumbnail" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET thumbnail_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .context("Failed to update content thumbnail_path")?;
                }
                _ => unreachable!(),
            }

            // 6c. Clean up old file if it exists and has no other references.
            // This is best-effort: if it fails we log a warning but don't roll back,
            // since the old file is already unreferenced in the database and the new
            // file is in place.
            if let Some(ref old_path_str) = old_path {
                let trimmed = old_path_str.trim();
                if !trimmed.is_empty() {
                    if let Err(err) =
                        remove_content_image_file_if_unreferenced(self, trimmed, app_data_dir)
                    {
                        tracing::warn!(
                            path = trimmed,
                            content_id = content_id,
                            error = %err,
                            "Failed to clean up old media file"
                        );
                    }
                }
            }

            // 6d. Atomically promote temp file to final location
            fs::rename(&temp_path, &final_path).map_err(|e| {
                format!(
                    "Failed to rename temporary file '{}' to final location '{}': {}",
                    temp_path.display(),
                    final_path.display(),
                    e
                )
            })?;

            // 6e. Commit the transaction
            self.conn
                .execute_batch("COMMIT")
                .context("Failed to commit transaction")?;

            Ok(final_path_str)
        })();

        match operation_result {
            Ok(path) => Ok(path),
            Err(err) => {
                // Roll back any database changes
                let _ = self.conn.execute_batch("ROLLBACK");
                // Clean up temp file
                cleanup_temp();
                Err(err)
            }
        }
    }
}

pub async fn replace_content_media(
    app_handle: AppHandle,
    input: crate::database::ReplaceContentMediaInput,
) -> Result<String, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.replace_content_media(
            input.content_id,
            &input.file_data,
            input.file_name.as_deref(),
            &input.media_type,
            &app_data_dir,
        )
    })
}
