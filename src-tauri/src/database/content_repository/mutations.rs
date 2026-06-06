//! Write operations for content records.
//!
//! This module contains all database methods that create, update, or delete
//! content records, including deduplication logic and position management.

use crate::database::*;
use rusqlite::OptionalExtension;
use super::media::{
    collect_content_image_paths, validate_content_media_paths,
    remove_content_image_file_if_unreferenced,
};

impl Database {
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
            let first_non_starred_position: Option<i64> = self.conn.query_row(
                "SELECT MIN(position) FROM contents WHERE library_id = ?1 AND is_starred = 0",
                params![input.library_id],
                |row| row.get(0),
            )?;
            let insertion_position: i64 = match first_non_starred_position {
                Some(position) => position,
                None => self.conn.query_row(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                    params![input.library_id],
                    |row| row.get(0),
                )?,
            };

            self.conn.execute(
                "UPDATE contents
                 SET position = position + 1
                 WHERE library_id = ?1 AND position >= ?2",
                params![input.library_id, insertion_position],
            )?;

            const MAX_RAPID_ID: i64 = 9_007_199_254_740_991;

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

            let first_non_starred_position: Option<i64> = self
                .conn
                .query_row(
                    "SELECT MIN(position) FROM contents WHERE library_id = ?1 AND is_starred = 0",
                    params![library_id],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            let insertion_position: i64 = match first_non_starred_position {
                Some(position) => position,
                None => self
                    .conn
                    .query_row(
                        "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
                        params![library_id],
                        |row| row.get(0),
                    )
                    .map_err(|e| e.to_string())?,
            };

            self.conn
                .execute(
                    "UPDATE contents
                     SET position = position + 1
                     WHERE library_id = ?1 AND position >= ?2",
                    params![library_id, insertion_position],
                )
                .map_err(|e| e.to_string())?;

            let next_rapid_id: i64 = self
                .conn
                .query_row(
                    "SELECT COALESCE(MAX(rapid_id), 0) + 1 FROM contents",
                    [],
                    |row| row.get(0),
                )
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

    pub fn update_content_position(&self, input: UpdateContentPositionInput) -> SqliteResult<()> {
        self.conn.execute(
            "UPDATE contents SET position = ?1 WHERE id = ?2",
            params![input.position, input.id],
        )?;

        Ok(())
    }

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

    pub fn update_content_rapid_id(
        &self,
        input: UpdateContentRapidIdInput,
    ) -> SqliteResult<Content> {
        if input.rapid_id <= 0 {
            return Err(rusqlite::Error::InvalidParameterName(
                "Rapid ID must be a positive integer".to_string(),
            ));
        }

        const MAX_RAPID_ID: i64 = 9_007_199_254_740_991;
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

    pub fn delete_content(&self, id: i64) -> SqliteResult<()> {
        self.conn
            .execute("DELETE FROM contents WHERE id = ?1", params![id])?;
        Ok(())
    }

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

        const ENSURE_MAX_RAPID_ID: i64 = 9_007_199_254_740_991;

        for content_id in pending_assignments {
            while seen_rapid_ids.contains(&next_rapid_id) {
                next_rapid_id += 1;
            }
            if next_rapid_id > ENSURE_MAX_RAPID_ID {
                next_rapid_id = 1;
                while seen_rapid_ids.contains(&next_rapid_id) {
                    next_rapid_id += 1;
                }
                if next_rapid_id > ENSURE_MAX_RAPID_ID {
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

    pub(in crate::database) fn repair_out_of_range_and_duplicate_rapid_ids(&self) -> SqliteResult<()> {
        const MAX_RAPID_ID: i64 = 9_007_199_254_740_991;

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
