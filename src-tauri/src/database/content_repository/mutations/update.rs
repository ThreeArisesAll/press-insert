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
use sha2::{Digest, Sha256};

impl Database {
    /// Update an existing content record, preserving its content type.
    ///
    /// The content type is determined from the existing record; only the fields
    /// relevant to that type are accepted. File fingerprints remain usable
    /// for recovery; import comparisons are computed from current fields.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if:
    /// - the content does not exist
    /// - the required field for the existing content type is empty/missing
    /// - `text_value` exceeds `MAX_TEXT_LENGTH`, or `note_text` exceeds `MAX_NOTE_LENGTH`
    /// - `url_value` does not start with `http://` or `https://`
    pub fn update_content(&self, input: UpdateContentInput) -> SqliteResult<Content> {
        let _media = super::super::media::lock_media_lifecycle();
        let existing = self.get_content(input.id)?;
        validate_media_paths_for_type(
            existing.content_type,
            &input.file_path,
            &input.thumbnail_path,
        )
        .map_err(|error| rusqlite::Error::InvalidParameterName(error.to_string()))?;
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

        let content_fingerprint = self.updated_file_fingerprint(
            &existing,
            file_path.as_deref(),
            note_text.as_deref(),
            &existing.tags,
        )?;
        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents
             SET text_value = ?1,
                 file_path = ?2,
                 note_text = ?3,
                 content_fingerprint = ?8,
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
                input.id,
                content_fingerprint
            ],
        )?;

        self.get_content(input.id)
    }

    /// Commit an entire edit draft before deleting any replaced media.
    pub fn edit_content(
        &self,
        input: EditContentInput,
        app_data_dir: &Path,
    ) -> Result<SetContentTagsResult, PressInsertError> {
        let _media = super::super::media::lock_media_lifecycle();
        let id = input.fields.id;
        let tx = self.conn.unchecked_transaction()?;
        let before = self.get_content(id)?;
        validate_media_paths_for_type(
            before.content_type,
            &input.fields.file_path,
            &input.fields.thumbnail_path,
        )?;
        self.update_content(input.fields)?;
        let tags = self.set_content_tags(UpdateContentTagsInput {
            id,
            tags: input.tags,
        })?;
        let content = self.update_content_rapid_alias(UpdateContentRapidAliasInput {
            id,
            rapid_alias: input.rapid_alias,
        })?;
        tx.commit()?;
        self.cleanup_candidate_file_paths(
            id,
            "edit_content",
            collect_content_file_paths(&before),
            app_data_dir,
        );
        Ok(SetContentTagsResult {
            content,
            truncated_tags: tags.truncated_tags,
        })
    }

    /// Set tags on a content record, normalizing and truncating as needed.
    ///
    /// Preserves raw file recovery hashes, recomputing legacy composites
    /// for the new tags. Returns the updated content and truncated tag strings.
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
        let existing = self.get_content(input.id)?;
        let content_fingerprint = self.updated_file_fingerprint(
            &existing,
            existing.file_path.as_deref(),
            existing.note_text.as_deref(),
            &result.tags,
        )?;
        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents
             SET tags = ?1,
                 content_fingerprint = ?4,
                 updated_at = ?2
             WHERE id = ?3",
            params![tags_json, now, input.id, content_fingerprint],
        )?;

        let content = self.get_content(input.id)?;
        Ok(SetContentTagsResult {
            content,
            truncated_tags: result.truncated_originals,
        })
    }

    fn updated_file_fingerprint(
        &self,
        existing: &Content,
        file_path: Option<&str>,
        note_text: Option<&str>,
        tags: &[String],
    ) -> SqliteResult<Option<String>> {
        if existing.content_type != ContentType::File {
            return Ok(None);
        }
        let previous: Option<String> = self.conn.query_row(
            "SELECT content_fingerprint FROM contents WHERE id = ?1",
            params![existing.id],
            |row| row.get(0),
        )?;
        let Some(file_hash) =
            file_path.and_then(|path| crate::file_utils::sha256_file(Path::new(path)).ok())
        else {
            // Without the bytes we cannot distinguish a raw hash from an
            // import composite or rebuild it with changed metadata.
            if previous.is_some()
                && file_path == existing.file_path.as_deref()
                && (note_text != existing.note_text.as_deref() || tags != existing.tags)
            {
                return Err(rusqlite::Error::InvalidParameterName(
                    "File is unavailable. Recover it before changing its note or tags.".to_string(),
                ));
            }
            // A changed path cannot reuse the old file's hash.
            return Ok(if file_path == existing.file_path.as_deref() {
                previous
            } else {
                None
            });
        };
        if previous.as_deref() == Some(file_hash.as_str()) {
            return Ok(Some(file_hash));
        }
        // Legacy recovery fingerprints include metadata; keep that format
        // rather than retaining a stale note/tag composite.
        let payload = format!(
            "file|{file_hash}|{}|{}",
            note_text.unwrap_or_default().trim(),
            tags.join(",")
        );
        Ok(Some(format!("{:x}", Sha256::digest(payload.as_bytes()))))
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
        let _media = super::super::media::lock_media_lifecycle();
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
