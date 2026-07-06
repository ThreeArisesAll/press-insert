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
        let file_path = if normalized_content_type == ContentType::File {
            Some(require_non_empty_text("file_path", &input.file_path)?)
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
        let note_text = if normalized_content_type.is_file() || normalized_content_type.is_text() {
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
    /// - `cleanup_label`: label passed to `cleanup_candidate_file_paths`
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
            let where_column = match content_type {
                ContentType::Text => "text_value",
                ContentType::Url => "url_value",
                ContentType::File => "file_path",
            };

            // Find all duplicates ordered by position (lowest = closest to top).
            let sql = format!(
                "SELECT id, position, file_path, thumbnail_path
                 FROM contents
                 WHERE library_id = ?1
                   AND content_type = ?2
                   AND {} = ?3
                 ORDER BY position ASC",
                where_column
            );

            let mut duplicate_stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
            let duplicate_rows = duplicate_stmt
                .query_map(params![library_id, content_type, value_field], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ))
                })
                .map_err(|e| e.to_string())?;

            let mut duplicates: Vec<(i64, i64)> = Vec::new();
            let mut extra_paths = HashSet::new();

            for (i, row) in duplicate_rows.enumerate() {
                let (id, position, file_path, thumbnail_path) = row.map_err(|e| e.to_string())?;
                if i == 0 {
                    // Primary: the duplicate closest to the top — will be preserved.
                    duplicates.push((id, position));
                } else {
                    // Extras: additional duplicates — to be deleted.
                    duplicates.push((id, position));
                    insert_non_empty_path(&mut extra_paths, &file_path);
                    insert_non_empty_path(&mut extra_paths, &thumbnail_path);
                }
            }

            if let Some(&(primary_id, primary_position)) = duplicates.first() {
                // --- Duplicate exists: move to top instead of delete+recreate ---

                // Delete extra duplicates (keep the primary).
                for &(id, _) in duplicates.iter().skip(1) {
                    self.conn
                        .execute("DELETE FROM contents WHERE id = ?1", params![id])
                        .map_err(|e| e.to_string())?;
                }

                // Move primary to the target position if not already there.
                let target_position = self
                    .compute_insertion_position(library_id)
                    .map_err(|e| e.to_string())?;

                if primary_position > target_position {
                    // Shift items between target and primary's old position up by 1,
                    // excluding the primary itself.
                    self.conn
                        .execute(
                            "UPDATE contents
                             SET position = position + 1
                             WHERE library_id = ?1
                               AND position >= ?2
                               AND position < ?3
                               AND id != ?4",
                            params![library_id, target_position, primary_position, primary_id],
                        )
                        .map_err(|e| e.to_string())?;
                    self.conn
                        .execute(
                            "UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3",
                            params![target_position, now, primary_id],
                        )
                        .map_err(|e| e.to_string())?;
                } else {
                    // Already at the target position — just bump updated_at.
                    self.conn
                        .execute(
                            "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
                            params![now, primary_id],
                        )
                        .map_err(|e| e.to_string())?;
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

                let text_value_for_insert: Option<&str> = match content_type {
                    ContentType::Text => Some(value_field),
                    ContentType::Url | ContentType::File => None,
                };
                let url_value_for_insert: Option<&str> = match content_type {
                    ContentType::Url => url_value,
                    ContentType::Text | ContentType::File => None,
                };
                let file_path_for_insert: Option<&str> = match content_type {
                    ContentType::File => Some(value_field),
                    ContentType::Text | ContentType::Url => None,
                };

                self.conn
                    .execute(
                        "INSERT INTO contents (rapid_id, library_id, content_type, text_value, file_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path, rapid_alias)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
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

    /// Compute the insertion position for a new content item in the given library.
    ///
    /// Returns the position of the first non-starred item (so the new item is
    /// inserted before it), or `MAX(position) + 1` if all items are starred.
    pub(super) fn compute_insertion_position(&self, library_id: i64) -> SqliteResult<i64> {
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
    pub(super) fn shift_positions_for_insert(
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
}
