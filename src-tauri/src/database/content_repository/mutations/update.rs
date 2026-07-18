//! Content update operations.
//!
//! This module contains all database methods that update existing content
//! records, including field updates, tag management, position changes, and
//! media cleanup.

use super::super::media::{collect_content_file_paths, validate_media_paths_for_type};
use super::rapid_id::{validate_rapid_alias, MAX_RAPID_ID};
use crate::database::*;
use crate::error::PressInsertError;
use rusqlite::OptionalExtension;

impl Database {
    /// Update an existing content record, preserving its content type.
    ///
    /// The content type is determined from the existing record; only the fields
    /// relevant to that type are accepted. Also clears `content_fingerprint`
    /// so the fingerprint is recomputed on next access.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if:
    /// - the content does not exist
    /// - the required field for the existing content type is empty/missing
    /// - `text_value` exceeds `MAX_TEXT_LENGTH`, or `note_text` exceeds `MAX_NOTE_LENGTH`
    /// - `url_value` does not start with `http://` or `https://`
    pub fn update_content(&self, input: UpdateContentInput) -> SqliteResult<Content> {
        let existing = self.get_content(input.id)?;
        // ponytail: note_text validation hoisted — all content types use the same logic
        let note_text = normalize_optional_non_empty_text("note_text", &input.note_text)?;
        if let Some(ref note) = note_text {
            validate_max_length("note_text", note, MAX_NOTE_LENGTH)?;
        }
        let (text_value, file_path, url_value, thumbnail_path) = match existing.content_type {
            ContentType::Text => {
                let text = require_non_empty_text("text_value", &input.text_value)?;
                validate_max_length("text_value", &text, MAX_TEXT_LENGTH)?;
                (Some(text), None, None, None)
            }
            ContentType::File => (
                None,
                Some(require_non_empty_text("file_path", &input.file_path)?),
                None,
                None,
            ),
            ContentType::Url => {
                let url = require_non_empty_text("url_value", &input.url_value)?;
                validate_url_scheme(&url)?;
                (
                    None,
                    None,
                    Some(url),
                    normalize_optional_non_empty_text("thumbnail_path", &input.thumbnail_path)?,
                )
            }
        };

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents
             SET text_value = ?1,
                 file_path = ?2,
                 note_text = ?3,
                 content_fingerprint = NULL,
                 -- ponytail: preserve thumbnail_fingerprint when thumbnail_path is
                 -- unchanged (e.g. editing note/url); clear it when the thumbnail
                 -- is replaced or removed. RHS reads the pre-update row value.
                 thumbnail_fingerprint = CASE WHEN thumbnail_path IS ?6 THEN thumbnail_fingerprint ELSE NULL END,
                 updated_at = ?4,
                 url_value = ?5,
                 thumbnail_path = ?6
             WHERE id = ?7",
            params![
                text_value,
                file_path,
                note_text,
                now,
                url_value,
                thumbnail_path,
                input.id
            ],
        )?;

        self.get_content(input.id)
    }

    /// Set tags on a content record, normalizing and truncating as needed.
    ///
    /// Clears `content_fingerprint` so the fingerprint is recomputed on next
    /// access. Returns the updated content and a list of original tag strings
    /// that were truncated.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if the number of tags after deduplication
    /// exceeds `MAX_TAGS_PER_CONTENT`.
    pub fn set_content_tags(
        &self,
        input: UpdateContentTagsInput,
    ) -> SqliteResult<SetContentTagsResult> {
        let result = normalize_tags(&input.tags);
        if result.tags.len() > MAX_TAGS_PER_CONTENT {
            return Err(rusqlite::Error::InvalidParameterName(format!(
                "Too many tags. Maximum is {}",
                MAX_TAGS_PER_CONTENT
            )));
        }
        let tags_json = serde_json::to_string(&result.tags).map_err(|_| {
            rusqlite::Error::InvalidParameterName("Invalid tags payload".to_string())
        })?;
        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents
             SET tags = ?1,
                 content_fingerprint = NULL,
                 updated_at = ?2
             WHERE id = ?3",
            params![tags_json, now, input.id],
        )?;

        let content = self.get_content(input.id)?;
        Ok(SetContentTagsResult {
            content,
            truncated_tags: result.truncated_originals,
        })
    }

    /// Update the position of a single content record.
    ///
    /// Unlike `update_content`, this does **not** update `updated_at`.
    pub fn update_content_position(&self, input: UpdateContentPositionInput) -> SqliteResult<()> {
        self.conn.execute(
            "UPDATE contents SET position = ?1 WHERE id = ?2",
            params![input.position, input.id],
        )?;

        Ok(())
    }

    /// Atomically update positions for multiple content records in the same
    /// library.
    ///
    /// Each item must reference a content record that belongs to the specified
    /// `library_id`. If any item fails (wrong library or missing record), the
    /// entire batch is rolled back.
    ///
    /// # Errors
    ///
    /// Returns `QueryReturnedNoRows` if any position update does not match
    /// exactly one row (e.g. content belongs to a different library).
    pub fn update_contents_positions(
        &self,
        input: UpdateContentPositionsInput,
    ) -> SqliteResult<()> {
        if input.positions.is_empty() {
            return Ok(());
        }

        let tx = self.conn.unchecked_transaction()?;

        for item in input.positions {
            let affected_rows = tx.execute(
                "UPDATE contents
                 SET position = ?1
                 WHERE id = ?2 AND library_id = ?3",
                params![item.position, item.id, input.library_id],
            )?;
            if affected_rows != 1 {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
        }

        tx.commit()?;
        Ok(())
    }

    /// Toggle the starred status of a content record.
    ///
    /// Updates `is_starred` and `updated_at` for the specified content.
    pub fn update_content_starred(
        &self,
        input: UpdateContentStarredInput,
    ) -> SqliteResult<Content> {
        let now = chrono::Utc::now().timestamp();
        self.conn.execute(
            "UPDATE contents SET is_starred = ?1, updated_at = ?2 WHERE id = ?3",
            params![input.is_starred, now, input.id],
        )?;

        self.get_content(input.id)
    }

    /// Update the rapid_id of a content record.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if:
    /// - `rapid_id` is not a positive integer
    /// - `rapid_id` exceeds `MAX_RAPID_ID`
    /// - `rapid_id` is already in use by a different content record
    pub fn update_content_rapid_id(
        &self,
        input: UpdateContentRapidIdInput,
    ) -> SqliteResult<Content> {
        if input.rapid_id <= 0 || input.rapid_id > MAX_RAPID_ID {
            return Err(rusqlite::Error::InvalidParameterName(format!(
                "Rapid ID must be between 1 and {}",
                MAX_RAPID_ID
            )));
        }

        let existing: Option<i64> = self
            .conn
            .query_row(
                "SELECT id FROM contents WHERE rapid_id = ?1 AND id != ?2",
                params![input.rapid_id, input.id],
                |row| row.get(0),
            )
            .optional()?;

        if existing.is_some() {
            return Err(rusqlite::Error::InvalidParameterName(format!(
                "Rapid ID {} is already in use",
                input.rapid_id
            )));
        }

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents SET rapid_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![input.rapid_id, now, input.id],
        )?;

        self.get_content(input.id)
    }

    /// Update the rapid_alias of a content record.
    ///
    /// Pass `None` or empty string to clear the alias.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if:
    /// - `rapid_alias` contains invalid characters (not `[a-zA-Z0-9_-]`)
    /// - `rapid_alias` does not contain at least one ASCII letter
    /// - `rapid_alias` exceeds `MAX_RAPID_ALIAS_LENGTH`
    /// - `rapid_alias` is already in use by a different content record (case-insensitive)
    pub fn update_content_rapid_alias(
        &self,
        input: UpdateContentRapidAliasInput,
    ) -> SqliteResult<Content> {
        let validated = validate_rapid_alias(&input.rapid_alias)?;

        if let Some(ref alias) = validated {
            let existing: Option<i64> = self
                .conn
                .query_row(
                    "SELECT id FROM contents WHERE LOWER(rapid_alias) = LOWER(?1) AND id != ?2",
                    params![alias, input.id],
                    |row| row.get(0),
                )
                .optional()?;

            if existing.is_some() {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "Rapid Alias '{}' is already in use",
                    alias
                )));
            }
        }

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents SET rapid_alias = ?1, updated_at = ?2 WHERE id = ?3",
            params![validated, now, input.id],
        )?;

        self.get_content(input.id)
    }

    /// Update a content record and clean up media files from the previous
    /// version that are no longer referenced.
    ///
    /// Validates media paths (file exists, is not a directory) before updating.
    pub fn update_content_with_file_cleanup(
        &self,
        input: UpdateContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, PressInsertError> {
        let content_id = input.id;
        let before_update = self.get_content(content_id)?;

        validate_media_paths_for_type(
            before_update.content_type,
            &input.file_path,
            &input.thumbnail_path,
        )?;

        let candidate_paths = collect_content_file_paths(&before_update);
        let updated = self.update_content(input)?;

        self.cleanup_candidate_file_paths(
            content_id,
            "update_content",
            candidate_paths,
            app_data_dir,
        );
        Ok(updated)
    }
}
