//! Cross-library content move and thumbnail update logic.
//!
//! This module handles moving content between libraries (with media file
//! relocation) and updating content thumbnails.

use super::media::{
    collect_content_file_paths, relocate_moved_content_media_path, rollback_media_relocation,
};
use crate::database::*;
use crate::error::PressInsertError;

impl Database {
    pub fn move_content_to_library(
        &self,
        input: MoveContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        let now = chrono::Utc::now().timestamp();
        let original_content = self
            .get_content(input.content_id)
            .map_err(|e| e.to_string())?;

        if original_content.library_id == input.new_library_id {
            return Ok(original_content);
        }
        let source_library = self
            .get_library(original_content.library_id)
            .map_err(|e| e.to_string())?;
        let target_library = self
            .get_library(input.new_library_id)
            .map_err(|e| e.to_string())?;

        let mut rollback_actions = Vec::new();
        let file_path = relocate_moved_content_media_path(
            self,
            &original_content.file_path,
            original_content.id,
            source_library.library_type,
            target_library.library_type,
            app_data_dir,
            &mut rollback_actions,
        )?;
        // thumbnail_path stays in page_thumbnails/ regardless of library type
        let thumbnail_path = original_content.thumbnail_path.clone();

        let original_position = original_content.position;
        let original_library_id = original_content.library_id;

        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: SqliteResult<i64> = (|| {
            // ponytail: single-query COALESCE replaces 3–5 sequential
            // MIN/MAX queries in the original implementation.
            let insertion_position: i64 = if original_content.is_starred {
                self.conn.query_row(
                    "SELECT COALESCE(
                        MIN(CASE WHEN is_starred = 1 THEN position END),
                        MIN(CASE WHEN is_starred = 0 THEN position END),
                        COALESCE(MAX(position), -1) + 1
                    ) FROM contents WHERE library_id = ?1",
                    params![input.new_library_id],
                    |row| row.get(0),
                )?
            } else {
                self.compute_insertion_position(input.new_library_id)?
            };

            self.shift_positions_for_insert(input.new_library_id, insertion_position)?;

            self.conn.execute(
                "DELETE FROM contents WHERE id = ?1",
                params![input.content_id],
            )?;

            self.conn.execute(
                "UPDATE contents SET position = position - 1
                 WHERE library_id = ?1 AND position > ?2",
                params![original_library_id, original_position],
            )?;

            let tags_json =
                serde_json::to_string(&original_content.tags).unwrap_or_else(|_| "[]".to_string());
            self.conn.execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, file_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path, rapid_alias)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                params![
                    original_content.rapid_id,
                    input.new_library_id,
                    original_content.content_type,
                    original_content.text_value,
                    file_path,
                    original_content.note_text,
                    tags_json,
                    original_content.is_starred,
                    insertion_position,
                    now,
                    now,
                    original_content.url_value,
                    thumbnail_path,
                    original_content.rapid_alias,
                ],
            )?;

            Ok(self.conn.last_insert_rowid())
        })();

        match operation_result {
            Ok(new_content_id) => {
                self.conn
                    .execute_batch("COMMIT")
                    .map_err(|e| e.to_string())?;
                self.get_content(new_content_id).map_err(|e| e.to_string())
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                rollback_media_relocation(&rollback_actions);
                Err(err.to_string())
            }
        }
    }
}

pub async fn move_content_to_library(
    app_handle: AppHandle,
    input: MoveContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        let moved_content = db
            .move_content_to_library(input, &app_data_dir)
            .map_err(PressInsertError::Internal)?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            moved_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(moved_content.id)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content_thumbnail(
    app_handle: AppHandle,
    input: crate::database::UpdateContentThumbnailInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        let existing = db
            .get_content(input.id)
            .map_err(PressInsertError::Database)?;
        if existing.content_type != ContentType::Url {
            return Err(PressInsertError::Validation {
                message: "Content is not a URL type".to_string(),
            });
        }
        let candidate_paths = collect_content_file_paths(&existing);
        let now = chrono::Utc::now().timestamp();
        db.conn.execute(
            "UPDATE contents SET thumbnail_path = ?1, content_fingerprint = NULL, updated_at = ?2 WHERE id = ?3",
            params![input.thumbnail_path, now, input.id],
        )
        .map_err(PressInsertError::Database)?;
        db.cleanup_candidate_file_paths(
            input.id,
            "update_content_thumbnail",
            candidate_paths,
            &app_data_dir,
        );
        db.get_content(input.id).map_err(PressInsertError::Database)
    })
}
