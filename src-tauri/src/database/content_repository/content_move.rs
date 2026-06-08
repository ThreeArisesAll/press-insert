//! Cross-library content move and thumbnail update logic.
//!
//! This module handles moving content between libraries (with media file
//! relocation) and updating content thumbnails.

use super::media::{
    insert_non_empty_path, relocate_moved_content_media_path, rollback_media_relocation, MediaKind,
};
use super::CONTENT_SELECT_COLUMNS;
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
        let image_path = relocate_moved_content_media_path(
            self,
            &original_content.image_path,
            original_content.id,
            source_library.library_type,
            target_library.library_type,
            MediaKind::Image,
            app_data_dir,
            &mut rollback_actions,
        )?;
        let video_path = relocate_moved_content_media_path(
            self,
            &original_content.video_path,
            original_content.id,
            source_library.library_type,
            target_library.library_type,
            MediaKind::Video,
            app_data_dir,
            &mut rollback_actions,
        )?;
        let audio_path = relocate_moved_content_media_path(
            self,
            &original_content.audio_path,
            original_content.id,
            source_library.library_type,
            target_library.library_type,
            MediaKind::Audio,
            app_data_dir,
            &mut rollback_actions,
        )?;
        // thumbnail_path stays in page_thumbnails/ regardless of library type
        let thumbnail_path = original_content.thumbnail_path.clone();

        let original_position = original_content.position;
        let original_library_id = original_content.library_id;
        let operation_result: SqliteResult<Content> = (|| {
            let tx = self.conn.unchecked_transaction()?;

            let insertion_position: i64 = if original_content.is_starred {
                let first_starred_position: Option<i64> = tx.query_row(
                    "SELECT MIN(position) FROM contents WHERE library_id = ?1 AND is_starred = 1",
                    params![input.new_library_id],
                    |row| row.get(0),
                )?;

                match first_starred_position {
                    Some(position) => position,
                    None => {
                        let first_normal_position: Option<i64> = tx.query_row(
                            "SELECT MIN(position) FROM contents WHERE library_id = ?1 AND is_starred = 0",
                            params![input.new_library_id],
                            |row| row.get(0),
                        )?;

                        match first_normal_position {
                            Some(position) => position,
                            None => tx.query_row(
                                "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                                params![input.new_library_id],
                                |row| row.get(0),
                            )?,
                        }
                    }
                }
            } else {
                let first_normal_position: Option<i64> = tx.query_row(
                    "SELECT MIN(position) FROM contents WHERE library_id = ?1 AND is_starred = 0",
                    params![input.new_library_id],
                    |row| row.get(0),
                )?;

                match first_normal_position {
                    Some(position) => position,
                    None => tx.query_row(
                        "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                        params![input.new_library_id],
                        |row| row.get(0),
                    )?,
                }
            };

            tx.execute(
                "UPDATE contents
                 SET position = position + 1
                 WHERE library_id = ?1 AND position >= ?2",
                params![input.new_library_id, insertion_position],
            )?;

            tx.execute(
                "DELETE FROM contents WHERE id = ?1",
                params![input.content_id],
            )?;

            tx.execute(
                "UPDATE contents SET position = position - 1
                 WHERE library_id = ?1 AND position > ?2",
                params![original_library_id, original_position],
            )?;

            let tags_json =
                serde_json::to_string(&original_content.tags).unwrap_or_else(|_| "[]".to_string());
            tx.execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                params![
                    original_content.rapid_id,
                    input.new_library_id,
                    original_content.content_type,
                    original_content.text_value,
                    image_path,
                    video_path,
                    audio_path,
                    original_content.note_text,
                    tags_json,
                    original_content.is_starred,
                    insertion_position,
                    now,
                    now,
                    original_content.url_value,
                    thumbnail_path,
                ],
            )?;

            let new_content_id = tx.last_insert_rowid();
            let new_content = tx.query_row(
                &format!("SELECT {CONTENT_SELECT_COLUMNS} FROM contents WHERE id = ?1"),
                params![new_content_id],
                |row| row_to_content(row),
            )?;

            tx.commit()?;
            Ok(new_content)
        })();

        match operation_result {
            Ok(new_content) => Ok(new_content),
            Err(err) => {
                rollback_media_relocation(&rollback_actions);
                Err(err.to_string())
            }
        }
    }
}

fn row_to_content(row: &rusqlite::Row) -> rusqlite::Result<Content> {
    Ok(Content {
        id: row.get(0)?,
        rapid_id: row.get(1)?,
        library_id: row.get(2)?,
        content_type: row.get(3)?,
        text_value: row.get(4)?,
        image_path: row.get(5)?,
        video_path: row.get(6)?,
        audio_path: row.get(7)?,
        note_text: row.get(8)?,
        tags: parse_tags_json(
            &row.get::<_, Option<String>>(9)?
                .unwrap_or_else(|| "[]".to_string()),
        ),
        is_starred: row.get::<_, i32>(10)? == 1,
        position: row.get(11)?,
        created_at: row.get(12)?,
        updated_at: row.get(13)?,
        url_value: row.get(14)?,
        thumbnail_path: row.get(15)?,
        file_path: None, // reserved for future Pdf support; column not yet in schema
    })
}

pub async fn move_content_to_library(
    app_handle: AppHandle,
    input: MoveContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| PressInsertError::Internal(format!("Failed to get app data directory: {}", error)))?;
    crate::database::with_database_write(&app_handle, |db| {
        let moved_content = db.move_content_to_library(input, &app_data_dir)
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
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| PressInsertError::Internal(format!("Failed to get app data directory: {}", error)))?;
    crate::database::with_database_write(&app_handle, |db| {
        let existing = db.get_content(input.id)
            .map_err(PressInsertError::Database)?;
        if existing.content_type != ContentType::Url {
            return Err(PressInsertError::Validation {
                message: "Content is not a URL type".to_string(),
            });
        }
        let candidate_paths = {
            let mut paths = HashSet::new();
            insert_non_empty_path(&mut paths, &existing.thumbnail_path);
            paths
        };
        let now = chrono::Utc::now().timestamp();
        db.conn.execute(
            "UPDATE contents SET thumbnail_path = ?1, content_fingerprint = NULL, updated_at = ?2 WHERE id = ?3",
            rusqlite::params![input.thumbnail_path, now, input.id],
        ).map_err(PressInsertError::Database)?;
        db.cleanup_candidate_image_paths(
            input.id,
            "update_content_thumbnail",
            candidate_paths,
            &app_data_dir,
        );
        db.get_content(input.id).map_err(PressInsertError::Database)
    })
}
