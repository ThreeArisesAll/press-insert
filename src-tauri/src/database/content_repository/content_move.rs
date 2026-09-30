//! Cross-library content transfer and thumbnail update logic.
//!
//! This module handles transferring content between libraries and updating
//! content thumbnails. File paths are preserved as-is during transfers —
//! media cleanup uses global reference counting, so physical relocation
//! is unnecessary.

use super::media::collect_content_file_paths;
use crate::database::*;
use crate::error::PressInsertError;
use sha2::Digest;

impl Database {
    pub fn transfer_content_to_library(
        &self,
        input: TransferContentInput,
    ) -> Result<Content, String> {
        let now = chrono::Utc::now().timestamp();

        // BEGIN IMMEDIATE before the first read: the source row snapshot feeds the
        // DELETE/INSERT rebuild below, so it must be taken under the write lock.
        // Reading first (then locking) lets a concurrent edit commit in between and
        // be silently overwritten by the stale snapshot — see
        // transfer_content_to_library_preserves_concurrent_committed_edit.
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: SqliteResult<Option<i64>> = (|| {
            let original_content = self.get_content(input.content_id)?;

            if original_content.library_id == input.new_library_id {
                return Ok(None);
            }

            // ponytail: file_path stays as-is — reference counting is global,
            // so physical relocation between directories is unnecessary.
            let file_path = original_content.file_path.clone();
            let thumbnail_path = original_content.thumbnail_path.clone();
            // Recovery fingerprints are backend-only columns and must survive
            // the DELETE/INSERT transfer along with the unchanged file paths.
            let (thumbnail_fingerprint, content_fingerprint): (Option<String>, Option<String>) =
                self.conn.query_row(
                    "SELECT thumbnail_fingerprint, content_fingerprint FROM contents WHERE id = ?1",
                    params![input.content_id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;

            let original_position = original_content.position;
            let original_library_id = original_content.library_id;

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
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, file_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path, thumbnail_fingerprint, rapid_alias, content_fingerprint)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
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
                    thumbnail_fingerprint,
                    original_content.rapid_alias,
                    content_fingerprint,
                ],
            )?;

            Ok(Some(self.conn.last_insert_rowid()))
        })();

        match operation_result {
            Ok(new_content_id) => {
                self.conn
                    .execute_batch("COMMIT")
                    .map_err(|e| e.to_string())?;
                // Same-library no-op returns the untouched row.
                let content_id = new_content_id.unwrap_or(input.content_id);
                self.get_content(content_id).map_err(|e| e.to_string())
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(err.to_string())
            }
        }
    }
}

pub async fn transfer_content_to_library(
    app_handle: AppHandle,
    input: TransferContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        let transferred_content = db
            .transfer_content_to_library(input)
            .map_err(PressInsertError::Internal)?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            transferred_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(transferred_content.id)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content_thumbnail(
    app_handle: AppHandle,
    input: crate::database::UpdateContentThumbnailInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    // ponytail: compute thumbnail fingerprint before acquiring the DB lock —
    // file I/O outside the transaction. sha256(thumbnail_bytes) lets
    // find-lost-files recover URL thumbnails moved/renamed on disk.
    let thumbnail_fingerprint: Option<String> = match &input.thumbnail_path {
        Some(path) if !path.trim().is_empty() => std::fs::read(path)
            .ok()
            .map(|bytes| format!("{:x}", sha2::Sha256::digest(&bytes))),
        _ => None,
    };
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
            "UPDATE contents SET thumbnail_path = ?1, thumbnail_fingerprint = ?2, content_fingerprint = NULL, updated_at = ?3 WHERE id = ?4",
            params![input.thumbnail_path, thumbnail_fingerprint, now, input.id],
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
