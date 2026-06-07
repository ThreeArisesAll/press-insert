//! Write operations for content records.
//!
//! This module contains all database methods that create, update, or delete
//! content records, including deduplication logic and position management.

use super::media::{collect_content_image_paths, validate_content_media_paths};
use crate::database::*;
use rusqlite::OptionalExtension;

/// Maximum valid value for rapid_id. Equivalent to `Number.MAX_SAFE_INTEGER` in JavaScript.
const MAX_RAPID_ID: i64 = 9_007_199_254_740_991;

impl Database {
    /// Create a new content record in the specified library.
    ///
    /// Validates the input fields according to the content type, assigns a
    /// position at the first non-starred slot (shifting existing items down),
    /// and allocates the next available rapid_id. The entire operation runs
    /// inside an immediate transaction.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if:
    /// - `content_type` is not a recognized variant
    /// - the required field for the content type is empty/missing
    /// - `text_value` or `note_text` exceeds `MAX_TEXT_LENGTH`
    /// - `url_value` does not start with `http://` or `https://`
    /// - rapid_id space is exhausted
    pub fn create_content(&self, input: CreateContentInput) -> SqliteResult<Content> {
        let normalized_content_type = ContentType::from_str(&input.content_type)
            .map_err(rusqlite::Error::InvalidParameterName)?;
        let text_value = if normalized_content_type.is_text() {
            let text = require_non_empty_text("text_value", &input.text_value)?;
            if text.chars().count() > MAX_TEXT_LENGTH {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "text_value too long. Maximum length is {} characters",
                    MAX_TEXT_LENGTH
                )));
            }
            Some(text)
        } else {
            None
        };
        let image_path = if normalized_content_type == ContentType::Image {
            Some(require_non_empty_text("image_path", &input.image_path)?)
        } else {
            None
        };
        let video_path = if normalized_content_type == ContentType::Video {
            Some(require_non_empty_text("video_path", &input.video_path)?)
        } else {
            None
        };
        let audio_path = if normalized_content_type == ContentType::Audio {
            Some(require_non_empty_text("audio_path", &input.audio_path)?)
        } else {
            None
        };
        let (url_value, thumbnail_path) = if normalized_content_type == ContentType::Url {
            let url = require_non_empty_text("url_value", &input.url_value)?;
            let trimmed = url.trim();
            if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
                return Err(rusqlite::Error::InvalidParameterName(
                    "url_value must start with http:// or https://".to_string(),
                ));
            }
            (
                Some(url),
                normalize_optional_non_empty_text("thumbnail_path", &input.thumbnail_path)?,
            )
        } else {
            (None, None)
        };
        let note_text = if normalized_content_type.is_media() || normalized_content_type.is_text() {
            let text = normalize_optional_non_empty_text("note_text", &input.note_text)?;
            if let Some(ref note) = text {
                if note.chars().count() > MAX_TEXT_LENGTH {
                    return Err(rusqlite::Error::InvalidParameterName(format!(
                        "note_text too long. Maximum length is {} characters",
                        MAX_TEXT_LENGTH
                    )));
                }
            }
            text
        } else {
            None
        };

        let now = chrono::Utc::now().timestamp();
        self.conn.execute_batch("BEGIN IMMEDIATE TRANSACTION")?;

        let operation_result: SqliteResult<i64> = (|| {
            let insertion_position = self.compute_insertion_position(input.library_id)?;
            self.shift_positions_for_insert(input.library_id, insertion_position)?;
            let next_rapid_id = self.allocate_next_rapid_id()?;

            self.conn.execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                params![
                    next_rapid_id,
                    input.library_id,
                    normalized_content_type,
                    text_value,
                    image_path,
                    video_path,
                    audio_path,
                    note_text,
                    false,
                    insertion_position,
                    now,
                    now,
                    url_value,
                    thumbnail_path,
                ],
            )?;

            Ok(self.conn.last_insert_rowid())
        })();

        match operation_result {
            Ok(content_id) => {
                self.conn.execute_batch("COMMIT")?;
                self.get_content(content_id)
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(err)
            }
        }
    }

    /// Create a text content record, replacing any existing duplicates in the
    /// same library with the same `text_value`.
    ///
    /// # Errors
    ///
    /// Returns a string error if `text_value` is empty or exceeds `MAX_TEXT_LENGTH`.
    pub fn create_text_content_replacing_duplicates(
        &self,
        library_id: i64,
        text_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        if text_value.trim().is_empty() {
            return Err("text_value cannot be empty".to_string());
        }
        if text_value.chars().count() > MAX_TEXT_LENGTH {
            return Err(format!(
                "text_value too long. Maximum length is {} characters",
                MAX_TEXT_LENGTH
            ));
        }

        self.create_content_replacing_duplicates(
            library_id,
            ContentType::Text,
            text_value,
            None,
            "create_text_content_replacing_duplicates",
            app_data_dir,
        )
    }

    /// Create a URL content record, replacing any existing duplicates in the
    /// same library with the same `url_value`.
    ///
    /// # Errors
    ///
    /// Returns a string error if `url_value` is empty, does not start with
    /// `http://` or `https://`, or exceeds `MAX_TEXT_LENGTH`.
    pub fn create_url_content_replacing_duplicates(
        &self,
        library_id: i64,
        url_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        if url_value.trim().is_empty() {
            return Err("url_value cannot be empty".to_string());
        }
        let trimmed = url_value.trim();
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
            return Err("url_value must start with http:// or https://".to_string());
        }
        if url_value.chars().count() > MAX_TEXT_LENGTH {
            return Err(format!(
                "url_value too long. Maximum length is {} characters",
                MAX_TEXT_LENGTH
            ));
        }

        self.create_content_replacing_duplicates(
            library_id,
            ContentType::Url,
            url_value,
            Some(url_value),
            "create_url_content_replacing_duplicates",
            app_data_dir,
        )
    }

    /// Parameterized dedup-and-create logic shared by text and URL content types.
    ///
    /// - `content_type`: `Text` or `Url`
    /// - `value_field`: the value to match against (text_value for Text, url_value for Url)
    /// - `url_value`: `Some(url)` for URL content, `None` for text content
    /// - `cleanup_label`: label passed to `cleanup_candidate_image_paths`
    fn create_content_replacing_duplicates(
        &self,
        library_id: i64,
        content_type: ContentType,
        value_field: &str,
        url_value: Option<&str>,
        cleanup_label: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        let now = chrono::Utc::now().timestamp();
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: Result<(i64, HashSet<String>), String> = (|| {
            let mut duplicate_paths = HashSet::new();

            let where_column = match content_type {
                ContentType::Text => "text_value",
                ContentType::Url => "url_value",
                _ => unreachable!("create_content_replacing_duplicates only supports Text/Url"),
            };
            let sql = format!(
                "SELECT id, image_path, video_path, audio_path, thumbnail_path
                 FROM contents
                 WHERE library_id = ?1
                   AND content_type = ?2
                   AND {} = ?3",
                where_column
            );

            let mut duplicate_stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;

            let duplicate_rows = duplicate_stmt
                .query_map(params![library_id, content_type, value_field], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                    ))
                })
                .map_err(|e| e.to_string())?;

            let mut duplicate_ids = Vec::new();
            for row in duplicate_rows {
                let (id, image_path, video_path, audio_path, thumbnail_path) =
                    row.map_err(|e| e.to_string())?;
                duplicate_ids.push(id);
                super::media::insert_non_empty_path(&mut duplicate_paths, &image_path);
                super::media::insert_non_empty_path(&mut duplicate_paths, &video_path);
                super::media::insert_non_empty_path(&mut duplicate_paths, &audio_path);
                super::media::insert_non_empty_path(&mut duplicate_paths, &thumbnail_path);
            }

            for duplicate_id in duplicate_ids {
                self.conn
                    .execute("DELETE FROM contents WHERE id = ?1", params![duplicate_id])
                    .map_err(|e| e.to_string())?;
            }

            let insertion_position: i64 = self
                .compute_insertion_position(library_id)
                .map_err(|e| e.to_string())?;
            self.shift_positions_for_insert(library_id, insertion_position)
                .map_err(|e| e.to_string())?;

            let next_rapid_id: i64 = self
                .allocate_next_rapid_id()
                .map_err(|e| e.to_string())?;

            let text_value_for_insert: Option<&str> = match content_type {
                ContentType::Text => Some(value_field),
                ContentType::Url => None,
                _ => unreachable!(),
            };
            let url_value_for_insert: Option<&str> = match content_type {
                ContentType::Url => url_value,
                ContentType::Text => None,
                _ => unreachable!(),
            };

            self.conn
                .execute(
                    "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                    params![
                        next_rapid_id,
                        library_id,
                        content_type,
                        text_value_for_insert,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        false,
                        insertion_position,
                        now,
                        now,
                        url_value_for_insert,
                        Option::<String>::None,
                    ],
                )
                .map_err(|e| e.to_string())?;

            Ok((self.conn.last_insert_rowid(), duplicate_paths))
        })();

        match operation_result {
            Ok((content_id, duplicate_paths)) => {
                self.conn
                    .execute_batch("COMMIT")
                    .map_err(|e| e.to_string())?;
                self.cleanup_candidate_image_paths(
                    content_id,
                    cleanup_label,
                    duplicate_paths,
                    app_data_dir,
                );
                self.get_content(content_id).map_err(|e| e.to_string())
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(err)
            }
        }
    }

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

    /// Delete a content record by ID. Does not clean up associated media files.
    pub fn delete_content(&self, id: i64) -> SqliteResult<()> {
        self.conn
            .execute("DELETE FROM contents WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// Delete a content record and clean up any media files that become
    /// unreferenced as a result.
    ///
    /// If the content does not exist, this is a no-op (no error).
    pub fn delete_content_with_image_cleanup(
        &self,
        id: i64,
        app_data_dir: &Path,
    ) -> Result<(), String> {
        let content_before_delete = self.get_content(id).optional().map_err(|e| e.to_string())?;
        self.delete_content(id).map_err(|e| e.to_string())?;

        if let Some(content) = content_before_delete {
            let candidate_paths = collect_content_image_paths(&content);
            self.cleanup_candidate_image_paths(id, "delete_content", candidate_paths, app_data_dir);
        }

        Ok(())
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
                    super::media::validate_media_path(path, app_data_dir)?;
                }
            }
            ContentType::Video => {
                if let Some(ref path) = input.video_path {
                    super::media::validate_media_path(path, app_data_dir)?;
                }
            }
            ContentType::Audio => {
                if let Some(ref path) = input.audio_path {
                    super::media::validate_media_path(path, app_data_dir)?;
                }
            }
            ContentType::Url => {
                if let Some(ref path) = input.thumbnail_path {
                    super::media::validate_media_path(path, app_data_dir)?;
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

    /// Ensure every content record has a valid, unique rapid_id.
    ///
    /// Scans all records ordered by `created_at`. Records with a missing,
    /// zero, or negative rapid_id are assigned the next available value.
    /// Existing valid rapid_ids are kept unchanged. Wraps around to scan from
    /// 1 when the next value would exceed `MAX_RAPID_ID`.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if rapid_id space is exhausted.
    pub(in crate::database) fn ensure_content_rapid_ids(&self) -> SqliteResult<()> {
        let mut row_stmt = self.conn.prepare(
            "SELECT id, rapid_id
             FROM contents
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows: Vec<(i64, Option<i64>)> = row_stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqliteResult<Vec<(i64, Option<i64>)>>>()?;

        let mut seen_rapid_ids: HashSet<i64> = HashSet::new();
        let mut max_rapid_id = 0_i64;
        let mut pending_assignments: Vec<i64> = Vec::new();

        for (content_id, current_rapid_id) in &rows {
            match current_rapid_id {
                Some(value) if *value > 0 && seen_rapid_ids.insert(*value) => {
                    if *value > max_rapid_id {
                        max_rapid_id = *value;
                    }
                }
                _ => pending_assignments.push(*content_id),
            }
        }

        let mut next_rapid_id = if seen_rapid_ids.is_empty() {
            1
        } else {
            max_rapid_id + 1
        };

        for content_id in pending_assignments {
            while seen_rapid_ids.contains(&next_rapid_id) {
                next_rapid_id += 1;
            }
            if next_rapid_id > MAX_RAPID_ID {
                next_rapid_id = 1;
                while seen_rapid_ids.contains(&next_rapid_id) {
                    next_rapid_id += 1;
                }
                if next_rapid_id > MAX_RAPID_ID {
                    return Err(rusqlite::Error::InvalidParameterName(
                        "Rapid ID space exhausted".to_string(),
                    ));
                }
            }
            self.conn.execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![next_rapid_id, content_id],
            )?;
            seen_rapid_ids.insert(next_rapid_id);
            next_rapid_id += 1;
        }

        Ok(())
    }

    /// Repair content records that have out-of-range or duplicate rapid_ids.
    ///
    /// Scans all records ordered by `created_at`. Records whose rapid_id is
    /// non-positive, exceeds `MAX_RAPID_ID`, or is a duplicate of an earlier
    /// record are reassigned to the next available value. Valid unique
    /// rapid_ids are kept unchanged.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if rapid_id space is exhausted.
    pub(in crate::database) fn repair_out_of_range_and_duplicate_rapid_ids(
        &self,
    ) -> SqliteResult<()> {

        let mut row_stmt = self.conn.prepare(
            "SELECT id, rapid_id
             FROM contents
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows: Vec<(i64, i64)> = row_stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqliteResult<Vec<(i64, i64)>>>()?;

        let mut seen_rapid_ids: HashSet<i64> = HashSet::new();
        let mut needs_repair: Vec<i64> = Vec::new();

        for (content_id, current_rapid_id) in &rows {
            let is_out_of_range = *current_rapid_id <= 0 || *current_rapid_id > MAX_RAPID_ID;
            let is_duplicate = !seen_rapid_ids.insert(*current_rapid_id);

            if is_out_of_range || is_duplicate {
                needs_repair.push(*content_id);
            }
        }

        if needs_repair.is_empty() {
            return Ok(());
        }

        let mut next_rapid_id: i64 = if seen_rapid_ids.is_empty() {
            1
        } else {
            let mut max_seen = 0_i64;
            for id in &seen_rapid_ids {
                if *id > max_seen {
                    max_seen = *id;
                }
            }
            max_seen + 1
        };

        for content_id in needs_repair {
            while seen_rapid_ids.contains(&next_rapid_id) || next_rapid_id > MAX_RAPID_ID {
                if next_rapid_id > MAX_RAPID_ID {
                    next_rapid_id = 1;
                } else {
                    next_rapid_id += 1;
                }
            }
            self.conn.execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![next_rapid_id, content_id],
            )?;
            seen_rapid_ids.insert(next_rapid_id);
            next_rapid_id += 1;
        }

        Ok(())
    }

    /// Compute the insertion position for a new content item in the given library.
    ///
    /// Returns the position of the first non-starred item (so the new item is
    /// inserted before it), or `MAX(position) + 1` if all items are starred.
    fn compute_insertion_position(&self, library_id: i64) -> SqliteResult<i64> {
        let first_non_starred_position: Option<i64> = self.conn.query_row(
            "SELECT MIN(position) FROM contents WHERE library_id = ?1 AND is_starred = 0",
            params![library_id],
            |row| row.get(0),
        )?;
        match first_non_starred_position {
            Some(position) => Ok(position),
            None => self.conn.query_row(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                params![library_id],
                |row| row.get(0),
            ),
        }
    }

    /// Shift positions of existing content items to make room for a new insertion.
    ///
    /// Increments `position` by 1 for all items in the library at or after the
    /// insertion position.
    fn shift_positions_for_insert(&self, library_id: i64, insertion_position: i64) -> SqliteResult<()> {
        self.conn.execute(
            "UPDATE contents
             SET position = position + 1
             WHERE library_id = ?1 AND position >= ?2",
            params![library_id, insertion_position],
        )?;
        Ok(())
    }

    /// Allocate the next available rapid_id for a new content record.
    ///
    /// Returns `MAX(rapid_id) + 1`. If that exceeds `MAX_RAPID_ID`, performs a
    /// linear scan from 1 to find the first unused slot.
    fn allocate_next_rapid_id(&self) -> SqliteResult<i64> {
        let mut next_rapid_id: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(rapid_id), 0) + 1 FROM contents",
            [],
            |row| row.get(0),
        )?;

        if next_rapid_id > MAX_RAPID_ID {
            let mut candidate: i64 = 1;
            loop {
                let exists: Option<i64> = self
                    .conn
                    .query_row(
                        "SELECT id FROM contents WHERE rapid_id = ?1",
                        params![candidate],
                        |row| row.get(0),
                    )
                    .optional()?;
                if exists.is_none() {
                    next_rapid_id = candidate;
                    break;
                }
                candidate += 1;
                if candidate > MAX_RAPID_ID {
                    return Err(rusqlite::Error::InvalidParameterName(
                        "Rapid ID space exhausted".to_string(),
                    ));
                }
            }
        }

        Ok(next_rapid_id)
    }

    /// Create database indexes for the contents table.
    ///
    /// Drops the legacy `idx_contents_library_rapid_id` index if it exists,
    /// then creates:
    /// - `idx_contents_rapid_id` (unique) on `rapid_id`
    /// - `idx_contents_library_position` on `(library_id, position)`
    /// - `idx_contents_library_fingerprint` on `(library_id, content_fingerprint)`
    pub(in crate::database) fn create_content_indexes(&self) -> SqliteResult<()> {
        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_library_rapid_id", [])?;
        self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_id
             ON contents(rapid_id)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_contents_library_position
             ON contents(library_id, position)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_contents_library_fingerprint
             ON contents(library_id, content_fingerprint)",
            [],
        )?;

        Ok(())
    }
}

pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    validate_content_media_paths(&input, &app_data_dir)?;
    crate::database::with_database(&app_handle, |db| {
        let created_content = db
            .create_content(input)
            .map_err(|error| format!("Failed to create content: {}", error))?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            created_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(created_content.id)
            .map_err(|error| format!("Failed to read created content: {}", error))
    })
}

pub async fn update_content(
    app_handle: AppHandle,
    input: UpdateContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.update_content_with_image_cleanup(input, &app_data_dir)
    })
}

pub async fn set_content_tags(
    app_handle: AppHandle,
    input: UpdateContentTagsInput,
) -> Result<SetContentTagsResult, String> {
    crate::database::with_database(&app_handle, |db| {
        db.set_content_tags(input)
            .map_err(|error| format!("Failed to set content tags: {}", error))
    })
}

pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_position(input)
            .map_err(|error| format!("Failed to update content position: {}", error))
    })
}

pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_contents_positions(input)
            .map_err(|error| format!("Failed to update content positions: {}", error))
    })
}

pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_starred(input)
            .map_err(|error| format!("Failed to update content starred status: {}", error))
    })
}

pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_rapid_id(input)
            .map_err(|error| format!("Failed to update content Rapid ID: {}", error))
    })
}

pub async fn delete_content(app_handle: AppHandle, id: i64) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.delete_content_with_image_cleanup(id, &app_data_dir)
    })
}

pub async fn clear_library_contents(app_handle: AppHandle, library_id: i64) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        let contents = db.get_contents_by_library(library_id).map_err(|error| {
            format!(
                "Failed to get contents for library {}: {}",
                library_id, error
            )
        })?;
        for content in contents {
            db.delete_content_with_image_cleanup(content.id, &app_data_dir)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn setup_test_db() -> Database {
        let conn = Connection::open_in_memory().expect("in-memory sqlite should open");
        conn.execute("PRAGMA foreign_keys = ON", [])
            .expect("foreign keys should enable");
        let db = Database { conn };
        db.create_tables()
            .expect("test tables should be created successfully");
        db
    }

    fn make_text_input(library_id: i64, text: &str) -> CreateContentInput {
        CreateContentInput {
            library_id,
            content_type: "text".to_string(),
            text_value: Some(text.to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        }
    }

    fn make_url_input(library_id: i64, url: &str) -> CreateContentInput {
        CreateContentInput {
            library_id,
            content_type: "url".to_string(),
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: Some(url.to_string()),
            thumbnail_path: None,
        }
    }

    // --- compute_insertion_position ---

    #[test]
    fn compute_insertion_position_returns_zero_for_empty_library() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let position = db
            .compute_insertion_position(library.id)
            .expect("should compute position");
        assert_eq!(position, 0, "empty library should start at position 0");
    }

    #[test]
    fn compute_insertion_position_returns_first_non_starred_position() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let starred = db
            .create_content(make_text_input(library.id, "starred"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
                params![starred.id],
            )
            .expect("should star content");

        let non_starred = db
            .create_content(make_text_input(library.id, "normal"))
            .expect("content should be created");

        let position = db
            .compute_insertion_position(library.id)
            .expect("should compute position");
        assert_eq!(
            position, non_starred.position,
            "should return first non-starred position"
        );
    }

    #[test]
    fn compute_insertion_position_returns_max_plus_one_when_all_starred() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(make_text_input(library.id, "starred1"))
            .expect("content should be created");
        let c2 = db
            .create_content(make_text_input(library.id, "starred2"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET is_starred = 1 WHERE id IN (?1, ?2)",
                params![c1.id, c2.id],
            )
            .expect("should star contents");

        let position = db
            .compute_insertion_position(library.id)
            .expect("should compute position");
        assert_eq!(
            position, 2,
            "all-starred library should return MAX(position) + 1"
        );
    }

    // --- allocate_next_rapid_id ---

    #[test]
    fn allocate_next_rapid_id_returns_one_for_empty_database() {
        let db = setup_test_db();
        let rapid_id = db
            .allocate_next_rapid_id()
            .expect("should allocate rapid_id");
        assert_eq!(rapid_id, 1, "empty database should start at rapid_id 1");
    }

    #[test]
    fn allocate_next_rapid_id_returns_max_plus_one() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        db.create_content(make_text_input(library.id, "first"))
            .expect("content should be created");

        let rapid_id = db
            .allocate_next_rapid_id()
            .expect("should allocate rapid_id");
        assert_eq!(rapid_id, 2, "should return MAX(rapid_id) + 1");
    }

    #[test]
    fn allocate_next_rapid_id_wraps_when_max_exceeded() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c = db
            .create_content(make_text_input(library.id, "max"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![MAX_RAPID_ID, c.id],
            )
            .expect("should set max rapid_id");

        let rapid_id = db
            .allocate_next_rapid_id()
            .expect("should wrap and find slot");
        assert_eq!(rapid_id, 1, "should wrap to first available slot");
    }

    // --- shift_positions_for_insert ---

    #[test]
    fn shift_positions_for_insert_shifts_existing_items() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        // Manually insert two items at known positions to avoid create_content side effects
        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, position, created_at, updated_at)
                 VALUES (1, ?1, 'text', 'first', 0, 1, 1)",
                params![library.id],
            )
            .expect("should insert first");
        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, position, created_at, updated_at)
                 VALUES (2, ?1, 'text', 'second', 1, 1, 1)",
                params![library.id],
            )
            .expect("should insert second");

        db.shift_positions_for_insert(library.id, 0)
            .expect("should shift positions");

        let positions: Vec<i64> = {
            let mut stmt = db
                .conn
                .prepare("SELECT position FROM contents WHERE library_id = ?1 ORDER BY rapid_id")
                .expect("should prepare");
            stmt.query_map(params![library.id], |row| row.get(0))
                .expect("should query")
                .filter_map(|r| r.ok())
                .collect()
        };
        assert_eq!(positions, vec![1, 2], "all items at or after position 0 should be shifted by 1");
    }

    // --- create_content starred position behavior ---

    #[test]
    fn create_content_inserts_after_starred_items() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let starred = db
            .create_content(make_text_input(library.id, "starred"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
                params![starred.id],
            )
            .expect("should star content");

        let new_content = db
            .create_content(make_text_input(library.id, "new"))
            .expect("new content should be created");

        let contents = db.get_contents(library.id).expect("should query");
        let starred_item = contents.iter().find(|c| c.id == starred.id).expect("not found");
        let new_item = contents
            .iter()
            .find(|c| c.id == new_content.id)
            .expect("not found");

        assert_eq!(
            starred_item.position, 0,
            "starred item should stay at position 0"
        );
        assert!(
            new_item.position > 0,
            "new non-starred item should be inserted after starred items"
        );
    }

    // --- create_url_content_replacing_duplicates ---

    #[test]
    fn create_url_content_replacing_duplicates_keeps_only_latest_url() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        db.create_content(make_url_input(library.id, "https://example.com"))
            .expect("first URL should be created");
        db.create_content(make_url_input(library.id, "https://example.com"))
            .expect("second URL should be created");

        let inserted = db
            .create_url_content_replacing_duplicates(library.id, "https://example.com", temp_dir.path())
            .expect("deduplicated URL insert should succeed");

        let contents = db.get_contents(library.id).expect("should query");
        let matching: Vec<_> = contents
            .iter()
            .filter(|c| c.content_type == ContentType::Url)
            .filter(|c| c.url_value.as_deref() == Some("https://example.com"))
            .collect();

        assert_eq!(matching.len(), 1, "only one URL should remain after dedup");
        assert_eq!(matching[0].id, inserted.id);
    }

    #[test]
    fn create_url_content_replacing_duplicates_rejects_invalid_url() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        let result = db.create_url_content_replacing_duplicates(
            library.id,
            "ftp://example.com",
            temp_dir.path(),
        );
        assert!(result.is_err(), "should reject non-http URL");

        let result = db.create_url_content_replacing_duplicates(library.id, "", temp_dir.path());
        assert!(result.is_err(), "should reject empty URL");
    }

    // --- update_content_starred ---

    #[test]
    fn update_content_starred_toggles_starred_status() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "hello"))
            .expect("content should be created");
        assert!(!content.is_starred, "new content should not be starred");

        let starred = db
            .update_content_starred(UpdateContentStarredInput {
                id: content.id,
                is_starred: true,
            })
            .expect("should star content");
        assert!(starred.is_starred, "content should be starred after toggle");

        let unstarred = db
            .update_content_starred(UpdateContentStarredInput {
                id: content.id,
                is_starred: false,
            })
            .expect("should unstar content");
        assert!(
            !unstarred.is_starred,
            "content should not be starred after second toggle"
        );
    }

    #[test]
    fn update_content_starred_updates_updated_at() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "hello"))
            .expect("content should be created");

        let original_updated_at = content.updated_at;
        let updated = db
            .update_content_starred(UpdateContentStarredInput {
                id: content.id,
                is_starred: true,
            })
            .expect("should star content");
        assert!(
            updated.updated_at >= original_updated_at,
            "updated_at should be updated when starring"
        );
    }

    // --- update_content for URL type ---

    #[test]
    fn update_content_url_type_updates_url_value() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_url_input(library.id, "https://old.com"))
            .expect("URL content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: Some("https://new.com".to_string()),
                thumbnail_path: None,
            })
            .expect("should update URL content");
        assert_eq!(
            updated.url_value.as_deref(),
            Some("https://new.com"),
            "url_value should be updated"
        );
    }

    #[test]
    fn update_content_url_type_rejects_invalid_url() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_url_input(library.id, "https://example.com"))
            .expect("URL content should be created");

        let result = db.update_content(UpdateContentInput {
            id: content.id,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: Some("ftp://bad.com".to_string()),
            thumbnail_path: None,
        });
        assert!(result.is_err(), "should reject non-http URL in update");
    }

    // --- update_content for image/video/audio types ---

    #[test]
    fn update_content_image_type_updates_image_path() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some("/old/image.png".to_string()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("image content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: Some("/new/image.png".to_string()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("should update image content");
        assert_eq!(
            updated.image_path.as_deref(),
            Some("/new/image.png"),
            "image_path should be updated"
        );
    }

    #[test]
    fn update_content_video_type_updates_video_path() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "video".to_string(),
                text_value: None,
                image_path: None,
                video_path: Some("/old/video.mp4".to_string()),
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("video content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: None,
                video_path: Some("/new/video.mp4".to_string()),
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("should update video content");
        assert_eq!(
            updated.video_path.as_deref(),
            Some("/new/video.mp4"),
            "video_path should be updated"
        );
    }

    #[test]
    fn update_content_audio_type_updates_audio_path() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "audio".to_string(),
                text_value: None,
                image_path: None,
                video_path: None,
                audio_path: Some("/old/audio.wav".to_string()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("audio content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: None,
                video_path: None,
                audio_path: Some("/new/audio.wav".to_string()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("should update audio content");
        assert_eq!(
            updated.audio_path.as_deref(),
            Some("/new/audio.wav"),
            "audio_path should be updated"
        );
    }

    // --- delete_content ---

    #[test]
    fn delete_content_removes_record() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "to-delete"))
            .expect("content should be created");

        db.delete_content(content.id)
            .expect("should delete content");

        let result = db.get_content(content.id);
        assert!(result.is_err(), "deleted content should not be found");
    }

    // --- update_content invalidates fingerprint ---

    #[test]
    fn update_content_clears_content_fingerprint() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "hello"))
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                params!["test-fingerprint", content.id],
            )
            .expect("should seed fingerprint");

        db.update_content(UpdateContentInput {
            id: content.id,
            text_value: Some("updated".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("should update content");

        let fingerprint: Option<String> = db
            .conn
            .query_row(
                "SELECT content_fingerprint FROM contents WHERE id = ?1",
                params![content.id],
                |row| row.get(0),
            )
            .expect("should query");
        assert_eq!(fingerprint, None, "fingerprint should be cleared after update");
    }

    // --- create_content_replacing_duplicates does not affect other types ---

    #[test]
    fn create_text_content_replacing_duplicates_does_not_remove_url_duplicates() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        // Create a URL content with the same value as the text we'll deduplicate
        db.create_content(make_url_input(library.id, "https://same-value.com"))
            .expect("URL content should be created");

        // Create text content with "https://same-value.com" as text
        db.create_content(make_text_input(library.id, "https://same-value.com"))
            .expect("text content should be created");

        db.create_text_content_replacing_duplicates(
            library.id,
            "https://same-value.com",
            temp_dir.path(),
        )
        .expect("deduplicated text insert should succeed");

        let contents = db.get_contents(library.id).expect("should query");
        let url_count = contents
            .iter()
            .filter(|c| c.content_type == ContentType::Url)
            .count();
        let text_count = contents
            .iter()
            .filter(|c| {
                c.content_type == ContentType::Text
                    && c.text_value.as_deref() == Some("https://same-value.com")
            })
            .count();

        assert_eq!(url_count, 1, "URL content should not be affected by text dedup");
        assert_eq!(text_count, 1, "only one text content should remain");
    }
}
