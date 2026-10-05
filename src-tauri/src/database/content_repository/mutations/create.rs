//! Content creation operations.
//!
//! This module contains all database methods that create content records,
//! including deduplication logic and position management.

use super::super::media::insert_non_empty_path;
use super::rapid_id::validate_rapid_alias;
use crate::database::*;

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
    /// - `text_value` exceeds `MAX_TEXT_LENGTH`, or `note_text` exceeds `MAX_NOTE_LENGTH`
    /// - `url_value` does not start with `http://` or `https://`
    /// - rapid_id space is exhausted
    pub fn create_content(&self, input: CreateContentInput) -> SqliteResult<Content> {
        let _media = super::super::media::lock_media_lifecycle();
        super::super::media::validate_content_media_paths(&input)
            .map_err(|error| rusqlite::Error::InvalidParameterName(error.to_string()))?;
        let normalized_content_type = ContentType::parse(&input.content_type)
            .map_err(rusqlite::Error::InvalidParameterName)?;
        let text_value = if normalized_content_type.is_text() {
            let text = require_non_empty_text("text_value", &input.text_value)?;
            validate_max_length("text_value", &text, MAX_TEXT_LENGTH)?;
            Some(text)
        } else {
            None
        };
        let file_path = if normalized_content_type == ContentType::File {
            Some(require_non_empty_text("file_path", &input.file_path)?)
        } else {
            None
        };
        let (url_value, thumbnail_path) = if normalized_content_type == ContentType::Url {
            let url = require_non_empty_text("url_value", &input.url_value)?;
            validate_url_scheme(&url)?;
            (
                Some(url),
                normalize_optional_non_empty_text("thumbnail_path", &input.thumbnail_path)?,
            )
        } else {
            (None, None)
        };
        let note_text = normalize_optional_non_empty_text("note_text", &input.note_text)?;
        if let Some(ref note) = note_text {
            validate_max_length("note_text", note, MAX_NOTE_LENGTH)?;
        }

        let now = chrono::Utc::now().timestamp();
        self.conn.execute_batch("BEGIN IMMEDIATE TRANSACTION")?;

        let operation_result: SqliteResult<i64> = (|| {
            let insertion_position = self.compute_insertion_position(input.library_id)?;
            self.shift_positions_for_insert(input.library_id, insertion_position)?;
            let next_rapid_id = self.allocate_next_rapid_id()?;
            let rapid_alias = validate_rapid_alias(&input.rapid_alias)?;

            self.conn.execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, file_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path, rapid_alias)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    next_rapid_id,
                    input.library_id,
                    normalized_content_type,
                    text_value,
                    file_path,
                    note_text,
                    false,
                    insertion_position,
                    now,
                    now,
                    url_value,
                    thumbnail_path,
                    rapid_alias,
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

    /// Ensure a text content record exists at the top of the library.
    ///
    /// If a matching record already exists, it is moved to the top
    /// (preserving its ID, rapid_id, and created_at). Any additional
    /// duplicates are removed. If no match exists, a new record is created.
    ///
    /// # Errors
    ///
    /// Returns a string error if `text_value` is empty or exceeds `MAX_TEXT_LENGTH`.
    /// `note_text` is not validated here (callers pass `None` for note_text).
    pub fn create_text_content_replacing_duplicates(
        &self,
        library_id: i64,
        text_value: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        if text_value.trim().is_empty() {
            return Err("text_value cannot be empty".to_string());
        }
        validate_max_length("text_value", text_value, MAX_TEXT_LENGTH)
            .map_err(|e| e.to_string())?;

        self.create_content_replacing_duplicates(
            library_id,
            ContentType::Text,
            text_value,
            None,
            None,
            "create_text_content_replacing_duplicates",
            app_data_dir,
        )
    }

    /// Ensure a URL content record exists at the top of the library.
    ///
    /// If a matching record already exists, it is moved to the top
    /// (preserving its ID, rapid_id, and created_at). Any additional
    /// duplicates are removed. If no match exists, a new record is created.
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
        validate_url_scheme(url_value).map_err(|e| e.to_string())?;
        validate_max_length("url_value", url_value, MAX_TEXT_LENGTH).map_err(|e| e.to_string())?;

        self.create_content_replacing_duplicates(
            library_id,
            ContentType::Url,
            url_value,
            Some(url_value),
            None,
            "create_url_content_replacing_duplicates",
            app_data_dir,
        )
    }

    /// Ensure a file content record exists at the top of the library.
    ///
    /// If a matching record (same `file_path`) already exists, it is moved
    /// to the top (preserving its ID, rapid_id, and created_at). Any
    /// additional duplicates are removed. If no match exists, a new record
    /// is created.
    ///
    /// # Errors
    ///
    /// Returns a string error if `file_path` is empty.
    pub fn create_file_content_replacing_duplicates(
        &self,
        library_id: i64,
        file_path: &str,
        content_fingerprint: Option<&str>,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        if file_path.trim().is_empty() {
            return Err("file_path cannot be empty".to_string());
        }

        self.create_content_replacing_duplicates(
            library_id,
            ContentType::File,
            file_path,
            None,
            content_fingerprint,
            "create_file_content_replacing_duplicates",
            app_data_dir,
        )
    }

    /// Move an existing duplicate to the top of the library, or create a new
    /// record if no duplicate exists.
    ///
    /// When a matching content record already exists in the library:
    /// - The first match (lowest position) is moved to the top, preserving
    ///   its original ID, rapid_id, and created_at.
    /// - Any additional duplicates are deleted and their media files cleaned up.
    ///
    /// When no match exists, a new record is created as in [`create_content`].
    ///
    /// - `content_type`: `Text`, `Url`, or `File`
    /// - `value_field`: the value to match against (text_value, url_value, or file_path)
    /// - `url_value`: `Some(url)` for URL content, `None` for text/file content
    /// - `content_fingerprint`: when `Some`, dedup by `content_fingerprint` column instead of
    ///   `value_field` — used for BinaryFile content where each write gets a unique
    ///   filename, making `file_path` dedup ineffective. The primary's old `file_path`
    ///   is updated to `value_field` (the new path) and collected for cleanup.
    /// - `cleanup_label`: label passed to `cleanup_candidate_file_paths`
    #[allow(clippy::too_many_arguments)]
    fn create_content_replacing_duplicates(
        &self,
        library_id: i64,
        content_type: ContentType,
        value_field: &str,
        url_value: Option<&str>,
        content_fingerprint: Option<&str>,
        cleanup_label: &str,
        app_data_dir: &Path,
    ) -> Result<Content, String> {
        let _media = super::super::media::lock_media_lifecycle();
        if content_type == ContentType::File {
            super::super::media::validate_media_path(value_field)
                .map_err(|error| error.to_string())?;
        }
        let now = chrono::Utc::now().timestamp();
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: Result<(i64, HashSet<String>), String> = (|| {
            // ponytail: BinaryFile gets a unique filename each write, so file_path
            // dedup never matches. When content_fingerprint is provided, dedup by
            // content hash instead — detects identical images even after restart.
            let (where_column, match_value) = match content_fingerprint {
                Some(fp) => ("content_fingerprint", fp),
                None => (
                    match content_type {
                        ContentType::Text => "text_value",
                        ContentType::Url => "url_value",
                        ContentType::File => "file_path",
                    },
                    value_field,
                ),
            };

            // Find all duplicates ordered by position (lowest = closest to top).
            // is_starred is needed to compute the correct move-to-top target:
            // starred content moves to position 0 (top of starred section),
            // non-starred content moves to the first non-starred position.
            let sql = format!(
                "SELECT id, position, file_path, thumbnail_path, is_starred
                 FROM contents
                 WHERE library_id = ?1
                   AND content_type = ?2
                   AND {} = ?3
                 ORDER BY position ASC",
                where_column
            );

            let mut duplicate_stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
            let duplicate_rows = duplicate_stmt
                .query_map(params![library_id, content_type, match_value], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, bool>(4)?,
                    ))
                })
                .map_err(|e| e.to_string())?;

            #[allow(clippy::type_complexity)]
            let mut primary: Option<(i64, i64, Option<String>, Option<String>, bool)> = None;
            let mut extra_ids: Vec<i64> = Vec::new();
            let mut extra_paths = HashSet::new();

            for row in duplicate_rows {
                let (id, position, file_path, thumbnail_path, is_starred) =
                    row.map_err(|e| e.to_string())?;
                if primary.is_none() {
                    primary = Some((id, position, file_path, thumbnail_path, is_starred));
                } else {
                    extra_ids.push(id);
                    insert_non_empty_path(&mut extra_paths, &file_path);
                    insert_non_empty_path(&mut extra_paths, &thumbnail_path);
                }
            }

            if let Some((
                primary_id,
                primary_position,
                primary_file_path,
                primary_thumbnail_path,
                primary_is_starred,
            )) = primary
            {
                // --- Duplicate exists: move to top instead of delete+recreate ---

                // When deduping by content_fingerprint, the primary's old
                // file_path is being replaced with the new file — collect it
                // for cleanup.
                if content_fingerprint.is_some() {
                    insert_non_empty_path(&mut extra_paths, &primary_file_path);
                    insert_non_empty_path(&mut extra_paths, &primary_thumbnail_path);
                }

                // Delete extra duplicates (keep the primary).
                for &id in &extra_ids {
                    self.conn
                        .execute("DELETE FROM contents WHERE id = ?1", params![id])
                        .map_err(|e| e.to_string())?;
                }

                // Move primary to the target position if not already there.
                let target_position =
                    self.compute_target_position(library_id, primary_is_starred)?;

                if primary_position > target_position {
                    // Shift items between target and primary's old position up by 1,
                    // excluding the primary itself.
                    self.shift_positions_range_excluding(
                        library_id,
                        target_position,
                        primary_position,
                        primary_id,
                    )?;
                    if content_fingerprint.is_some() {
                        self.conn
                            .execute(
                                "UPDATE contents SET position = ?1, file_path = ?2, content_fingerprint = ?3, updated_at = ?4 WHERE id = ?5",
                                params![target_position, value_field, content_fingerprint, now, primary_id],
                            )
                            .map_err(|e| e.to_string())?;
                    } else {
                        self.conn
                            .execute(
                                "UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3",
                                params![target_position, now, primary_id],
                            )
                            .map_err(|e| e.to_string())?;
                    }
                } else {
                    // Already at the target position.
                    if content_fingerprint.is_some() {
                        self.conn
                            .execute(
                                "UPDATE contents SET file_path = ?1, content_fingerprint = ?2, updated_at = ?3 WHERE id = ?4",
                                params![value_field, content_fingerprint, now, primary_id],
                            )
                            .map_err(|e| e.to_string())?;
                    } else {
                        self.conn
                            .execute(
                                "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
                                params![now, primary_id],
                            )
                            .map_err(|e| e.to_string())?;
                    }
                }

                Ok((primary_id, extra_paths))
            } else {
                // --- No duplicate: create a new record ---

                let insertion_position: i64 = self
                    .compute_insertion_position(library_id)
                    .map_err(|e| e.to_string())?;
                self.shift_positions_for_insert(library_id, insertion_position)
                    .map_err(|e| e.to_string())?;

                let next_rapid_id: i64 =
                    self.allocate_next_rapid_id().map_err(|e| e.to_string())?;

                let (text_value_for_insert, url_value_for_insert, file_path_for_insert) =
                    match content_type {
                        ContentType::Text => (Some(value_field), None, None),
                        ContentType::Url => (None, url_value, None),
                        ContentType::File => (None, None, Some(value_field)),
                    };

                self.conn
                    .execute(
                        "INSERT INTO contents (rapid_id, library_id, content_type, text_value, file_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path, rapid_alias, content_fingerprint)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                        params![
                            next_rapid_id,
                            library_id,
                            content_type,
                            text_value_for_insert,
                            file_path_for_insert,
                            Option::<String>::None,
                            false,
                            insertion_position,
                            now,
                            now,
                            url_value_for_insert,
                            Option::<String>::None,
                            Option::<String>::None,
                            content_fingerprint,
                        ],
                    )
                    .map_err(|e| e.to_string())?;

                Ok((self.conn.last_insert_rowid(), HashSet::new()))
            }
        })();

        match operation_result {
            Ok((content_id, duplicate_paths)) => {
                self.conn
                    .execute_batch("COMMIT")
                    .map_err(|e| e.to_string())?;
                self.cleanup_candidate_file_paths(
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

    /// Move an existing file content record to the top of the library by
    /// content fingerprint, without writing a new file or creating a new
    /// record or updating `file_path`.
    ///
    /// Called when the clipboard change count changed but the content hash
    /// matches the last saved hash — the user re-copied the same image.
    ///
    /// Returns `Ok(Some(content))` if a record was found and moved,
    /// `Ok(None)` if no matching record was found.
    pub fn move_file_content_to_top_by_fingerprint(
        &self,
        library_id: i64,
        content_fingerprint: &str,
    ) -> Result<Option<Content>, String> {
        let _media = super::super::media::lock_media_lifecycle();
        let now = chrono::Utc::now().timestamp();
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: Result<Option<i64>, String> = (|| {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT id, position, is_starred
                     FROM contents
                     WHERE library_id = ?1
                       AND content_type = ?2
                       AND content_fingerprint = ?3
                     ORDER BY position ASC",
                )
                .map_err(|e| e.to_string())?;

            let rows = stmt
                .query_map(
                    params![library_id, ContentType::File, content_fingerprint],
                    |row| {
                        Ok((
                            row.get::<_, i64>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, bool>(2)?,
                        ))
                    },
                )
                .map_err(|e| e.to_string())?;

            let mut primary: Option<(i64, i64, bool)> = None;
            let mut extra_ids: Vec<i64> = Vec::new();

            for row in rows {
                let (id, position, is_starred) = row.map_err(|e| e.to_string())?;
                if primary.is_none() {
                    primary = Some((id, position, is_starred));
                } else {
                    extra_ids.push(id);
                }
            }

            let Some((primary_id, primary_position, primary_is_starred)) = primary else {
                return Ok(None);
            };

            // Delete extra duplicates.
            for &id in &extra_ids {
                self.conn
                    .execute("DELETE FROM contents WHERE id = ?1", params![id])
                    .map_err(|e| e.to_string())?;
            }

            let target_position = self.compute_target_position(library_id, primary_is_starred)?;

            if primary_position > target_position {
                self.shift_positions_range_excluding(
                    library_id,
                    target_position,
                    primary_position,
                    primary_id,
                )?;
                self.conn
                    .execute(
                        "UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3",
                        params![target_position, now, primary_id],
                    )
                    .map_err(|e| e.to_string())?;
            } else {
                self.conn
                    .execute(
                        "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
                        params![now, primary_id],
                    )
                    .map_err(|e| e.to_string())?;
            }

            Ok(Some(primary_id))
        })();

        match operation_result {
            Ok(maybe_id) => {
                self.conn
                    .execute_batch("COMMIT")
                    .map_err(|e| e.to_string())?;
                match maybe_id {
                    Some(id) => self.get_content(id).map(Some).map_err(|e| e.to_string()),
                    None => Ok(None),
                }
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(err)
            }
        }
    }

    /// Compute the insertion position for a new content item in the given library.
    ///
    /// Returns the position of the first non-starred item (so the new item is
    /// inserted before it), or `MAX(position) + 1` if all items are starred.
    pub(in crate::database) fn compute_insertion_position(
        &self,
        library_id: i64,
    ) -> SqliteResult<i64> {
        // ponytail: single-query COALESCE — MIN(CASE...) finds first non-starred
        // slot; falls through to MAX(position)+1 when all are starred or empty.
        self.conn.query_row(
            "SELECT COALESCE(
                MIN(CASE WHEN is_starred = 0 THEN position END),
                COALESCE(MAX(position), -1) + 1
            ) FROM contents WHERE library_id = ?1",
            params![library_id],
            |row| row.get(0),
        )
    }

    /// Shift positions of existing content items to make room for a new insertion.
    ///
    /// Increments `position` by 1 for all items in the library at or after the
    /// insertion position.
    pub(in crate::database) fn shift_positions_for_insert(
        &self,
        library_id: i64,
        insertion_position: i64,
    ) -> SqliteResult<()> {
        self.conn.execute(
            "UPDATE contents
             SET position = position + 1
             WHERE library_id = ?1 AND position >= ?2",
            params![library_id, insertion_position],
        )?;
        Ok(())
    }

    /// Compute the move-to-top target position for a content item.
    ///
    /// Starred content targets position 0 (top of starred section);
    /// non-starred content targets the first non-starred position
    /// (below any starred items).
    fn compute_target_position(&self, library_id: i64, is_starred: bool) -> Result<i64, String> {
        if is_starred {
            Ok(0)
        } else {
            self.compute_insertion_position(library_id)
                .map_err(|e| e.to_string())
        }
    }

    /// Shift positions in the range [target, before) by +1, excluding `exclude_id`.
    ///
    /// Used when moving an existing record to the top: items between the
    /// target position and the record's old position are shifted down by 1
    /// to make room.
    fn shift_positions_range_excluding(
        &self,
        library_id: i64,
        target: i64,
        before: i64,
        exclude_id: i64,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE contents
                 SET position = position + 1
                 WHERE library_id = ?1
                   AND position >= ?2
                   AND position < ?3
                   AND id != ?4",
                params![library_id, target, before, exclude_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
