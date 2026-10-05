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
    /// Move one ordered selection atomically and return its committed library state.
    pub fn transfer_contents_to_library(
        &self,
        input: TransferContentsInput,
        app_data_dir: &Path,
    ) -> Result<TransferContentsResult, PressInsertError> {
        let mut requested_ids = HashSet::new();
        let content_ids: Vec<_> = input
            .content_ids
            .into_iter()
            .filter(|id| requested_ids.insert(*id))
            .collect();
        // Lock before reading rows. The transaction rolls back on every error,
        // including a failed commit; concurrent edits cannot feed a stale rebuild.
        let transaction = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        // The existing AUTOINCREMENT sequence includes deleted rows. Transfers
        // allocate no IDs, so this boundary remains stable until commit.
        let content_id_watermark = self.conn.query_row(
            "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'contents'), 0)",
            [],
            |row| row.get::<_, ContentId>(0),
        )?;
        if content_ids.is_empty() {
            transaction.commit()?;
            return Ok(TransferContentsResult {
                moved_content_ids: Vec::new(),
                affected_libraries: Vec::new(),
                content_id_watermark,
            });
        }
        let target_library = self.get_library(input.new_library_id)?;
        let requested_contents = content_ids
            .iter()
            .map(|id| self.get_content(*id))
            .collect::<SqliteResult<Vec<_>>>()?;
        let limit = crate::database::db::capped_library_item_limit(target_library.library_type);
        if let Some(limit) = limit {
            if content_ids.len() > limit {
                return Err(PressInsertError::Validation {
                    message: format!(
                        "A transfer selection cannot exceed the target library limit of {} items",
                        limit
                    ),
                });
            }
        }

        let moved_content_ids: Vec<_> = requested_contents
            .iter()
            .filter(|content| content.library_id != input.new_library_id)
            .map(|content| content.id)
            .collect();
        let mut affected_library_ids = Vec::new();
        for content in &requested_contents {
            if !affected_library_ids.contains(&content.library_id) {
                affected_library_ids.push(content.library_id);
            }
        }
        if !affected_library_ids.contains(&input.new_library_id) {
            affected_library_ids.push(input.new_library_id);
        }

        // Protect every selected ID, including items already in the target.
        // Preserve moved IDs even when they are older than same-second target rows.
        let mut evicted_contents = Vec::new();
        if let Some(limit) = limit {
            let target_contents = self.get_contents(input.new_library_id)?;
            let excess = (target_contents.len() + moved_content_ids.len()).saturating_sub(limit);
            let mut candidates: Vec<_> = target_contents
                .into_iter()
                .filter(|content| !requested_ids.contains(&content.id))
                .collect();
            candidates.sort_by_key(|content| (content.created_at, content.id));
            evicted_contents.extend(candidates.into_iter().take(excess));
        }

        let now = chrono::Utc::now().timestamp();
        // Inserting from the end keeps the requested order inside the starred
        // and ordinary groups, before the target's existing group members.
        for requested in requested_contents.iter().rev() {
            if requested.library_id == input.new_library_id {
                continue;
            }
            // Earlier moves may have compacted this source library's positions.
            let current = self.get_content(requested.id)?;
            let insertion_position = if current.is_starred {
                self.conn.query_row(
                    "SELECT COALESCE(
                        MIN(CASE WHEN is_starred = 1 THEN position END),
                        MIN(CASE WHEN is_starred = 0 THEN position END),
                        COALESCE(MAX(position), -1) + 1
                    ) FROM contents WHERE library_id = ?1",
                    params![input.new_library_id],
                    |row| row.get::<_, i64>(0),
                )?
            } else {
                self.compute_insertion_position(input.new_library_id)?
            };
            self.shift_positions_for_insert(input.new_library_id, insertion_position)?;
            // Updating only placement preserves payload, tags and backend fingerprints.
            self.conn.execute(
                "UPDATE contents SET library_id = ?1, position = ?2, created_at = ?3, updated_at = ?3
                 WHERE id = ?4",
                params![input.new_library_id, insertion_position, now, current.id],
            )?;
            self.conn.execute(
                "UPDATE contents SET position = position - 1
                 WHERE library_id = ?1 AND position > ?2",
                params![current.library_id, current.position],
            )?;
        }

        for evicted in &evicted_contents {
            let current = self.get_content(evicted.id)?;
            self.conn
                .execute("DELETE FROM contents WHERE id = ?1", params![current.id])?;
            self.conn.execute(
                "UPDATE contents SET position = position - 1
                 WHERE library_id = ?1 AND position > ?2",
                params![current.library_id, current.position],
            )?;
        }

        // Read the complete result before commit so a query failure is atomic too.
        let affected_libraries = affected_library_ids
            .into_iter()
            .map(|library_id| {
                Ok(LibraryContentsSnapshot {
                    library_id,
                    contents: self.get_contents(library_id)?,
                })
            })
            .collect::<SqliteResult<Vec<_>>>()?;
        transaction.commit()?;

        // Only committed evictions may remove media; shared paths remain referenced.
        for evicted in &evicted_contents {
            self.cleanup_candidate_file_paths(
                evicted.id,
                "transfer_contents_to_library",
                collect_content_file_paths(evicted),
                app_data_dir,
            );
        }
        Ok(TransferContentsResult {
            moved_content_ids,
            affected_libraries,
            content_id_watermark,
        })
    }
}

pub fn transfer_contents_to_library(
    app_handle: AppHandle,
    input: TransferContentsInput,
) -> Result<TransferContentsResult, PressInsertError> {
    let _media = super::media::lock_media_lifecycle();
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        db.transfer_contents_to_library(input, &app_data_dir)
    })
}

pub fn update_content_thumbnail(
    app_handle: AppHandle,
    input: crate::database::UpdateContentThumbnailInput,
) -> Result<Content, PressInsertError> {
    let _media = super::media::lock_media_lifecycle();
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::media_protocol::validate_media_grants(&app_handle, &None, &input.thumbnail_path)?;
    // ponytail: compute thumbnail fingerprint before acquiring the DB lock —
    // file I/O outside the transaction. sha256(thumbnail_bytes) lets
    // find-lost-files recover URL thumbnails moved/renamed on disk.
    if let Some(path) = input
        .thumbnail_path
        .as_deref()
        .filter(|p| !p.trim().is_empty())
    {
        super::media::validate_media_path(path)?;
    }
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
