//! Content update operations.
//!
//! This module contains all database methods that update existing content
//! records, including field updates, tag management, position changes, and
//! media cleanup.

use super::super::media::{collect_content_image_paths, validate_media_path};
use super::rapid_id::MAX_RAPID_ID;
use crate::database::*;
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
    /// - `text_value` or `note_text` exceeds `MAX_TEXT_LENGTH`
    /// - `url_value` does not start with `http://` or `https://`
    pub fn update_content(&self, input: UpdateContentInput) -> SqliteResult<Content> {
        let existing = self.get_content(input.id)?;
        let (text_value, image_path, video_path, audio_path, note_text, url_value, thumbnail_path) =
            match existing.content_type {
                ContentType::Text => {
                    let text = require_non_empty_text("text_value", &input.text_value)?;
                    if text.chars().count() > MAX_TEXT_LENGTH {
                        return Err(rusqlite::Error::InvalidParameterName(format!(
                            "text_value too long. Maximum length is {} characters",
                            MAX_TEXT_LENGTH
                        )));
                    }
                    (
                        Some(text),
                        None,
                        None,
                        None,
                        normalize_optional_non_empty_text("note_text", &input.note_text)?,
                        None,
                        None,
                    )
                }
                ContentType::Image => (
                    None,
                    Some(require_non_empty_text("image_path", &input.image_path)?),
                    None,
                    None,
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                    None,
                ),
                ContentType::Video => (
                    None,
                    None,
                    Some(require_non_empty_text("video_path", &input.video_path)?),
                    None,
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                    None,
                ),
                ContentType::Audio => (
                    None,
                    None,
                    None,
                    Some(require_non_empty_text("audio_path", &input.audio_path)?),
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                    None,
                ),
                ContentType::Url => {
                    let url = require_non_empty_text("url_value", &input.url_value)?;
                    let trimmed = url.trim();
                    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
                        return Err(rusqlite::Error::InvalidParameterName(
                            "url_value must start with http:// or https://".to_string(),
                        ));
                    }
                    (
                        None,
                        None,
                        None,
                        None,
                        normalize_optional_non_empty_text("note_text", &input.note_text)?,
                        Some(url),
                        normalize_optional_non_empty_text("thumbnail_path", &input.thumbnail_path)?,
                    )
                }
                ContentType::Pdf => (
                    None,
                    None,
                    None,
                    None,
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                    None,
                ),
            };
        if let Some(ref note) = note_text {
            if note.chars().count() > MAX_TEXT_LENGTH {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "note_text too long. Maximum length is {} characters",
                    MAX_TEXT_LENGTH
                )));
            }
        }

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents
             SET text_value = ?1,
                 image_path = ?2,
                 video_path = ?3,
                 audio_path = ?4,
                 note_text = ?5,
                 content_fingerprint = NULL,
                 updated_at = ?6,
                 url_value = ?7,
                 thumbnail_path = ?8
             WHERE id = ?9",
            params![
                text_value,
                image_path,
                video_path,
                audio_path,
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
        let is_starred_int = if input.is_starred { 1 } else { 0 };

        self.conn.execute(
            "UPDATE contents SET is_starred = ?1, updated_at = ?2 WHERE id = ?3",
            params![is_starred_int, now, input.id],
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
        if input.rapid_id <= 0 {
            return Err(rusqlite::Error::InvalidParameterName(
                "Rapid ID must be a positive integer".to_string(),
            ));
        }

        if input.rapid_id > MAX_RAPID_ID {
            return Err(rusqlite::Error::InvalidParameterName(format!(
                "Rapid ID must not exceed {}",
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

    /// Update a content record and clean up media files from the previous
    /// version that are no longer referenced.
    ///
    /// Validates media paths against allowed directories before updating.
    pub fn update_content_with_image_cleanup(
        &self,
        input: UpdateContentInput,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        let content_id = input.id;
        let before_update = self.get_content(content_id).map_err(|e| e.to_string())?;

        // Validate media path against allowed directories before updating
        match before_update.content_type {
            ContentType::Image => {
                if let Some(ref path) = input.image_path {
                    validate_media_path(path, app_data_dir)?;
                }
            }
            ContentType::Video => {
                if let Some(ref path) = input.video_path {
                    validate_media_path(path, app_data_dir)?;
                }
            }
            ContentType::Audio => {
                if let Some(ref path) = input.audio_path {
                    validate_media_path(path, app_data_dir)?;
                }
            }
            ContentType::Url => {
                if let Some(ref path) = input.thumbnail_path {
                    validate_media_path(path, app_data_dir)?;
                }
            }
            _ => {}
        }

        let candidate_paths = collect_content_image_paths(&before_update);
        let updated = self.update_content(input).map_err(|e| e.to_string())?;

        self.cleanup_candidate_image_paths(
            content_id,
            "update_content",
            candidate_paths,
            app_data_dir,
        );
        Ok(updated)
    }
}
