use super::*;
use rusqlite::params_from_iter;
use rusqlite::OptionalExtension;
use std::fs;
use std::path::PathBuf;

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

    pub fn get_contents(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC",
        )?;

        let contents = stmt.query_map(params![library_id], |row| {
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
            })
        })?;

        contents.collect()
    }

    pub fn get_oldest_content_ids(
        &self,
        library_id: i64,
        count_to_delete: usize,
    ) -> SqliteResult<Vec<i64>> {
        let mut stmt = self.conn.prepare(
            "SELECT id
             FROM contents
             WHERE library_id = ?1
             ORDER BY created_at ASC
             LIMIT ?2",
        )?;

        let ids = stmt.query_map(params![library_id, count_to_delete as i64], |row| {
            Ok(ContentIdOnly { id: row.get(0)? })
        })?;

        ids.map(|r| r.map(|c| c.id)).collect()
    }

    pub fn count_contents(&self, library_id: i64) -> SqliteResult<i64> {
        let mut stmt = self
            .conn
            .prepare("SELECT COUNT(*) FROM contents WHERE library_id = ?1")?;
        stmt.query_row(params![library_id], |row| row.get(0))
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

        let now = chrono::Utc::now().timestamp();
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: Result<(i64, HashSet<String>), String> = (|| {
            let mut duplicate_paths = HashSet::new();

            let mut duplicate_stmt = self
                .conn
                .prepare(
                    "SELECT id, image_path, video_path, audio_path, thumbnail_path
                     FROM contents
                     WHERE library_id = ?1
                       AND content_type = ?2
                       AND text_value = ?3",
                )
                .map_err(|e| e.to_string())?;

            let duplicate_rows = duplicate_stmt
                .query_map(params![library_id, ContentType::Text, text_value], |row| {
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
                insert_non_empty_path(&mut duplicate_paths, &image_path);
                insert_non_empty_path(&mut duplicate_paths, &video_path);
                insert_non_empty_path(&mut duplicate_paths, &audio_path);
                insert_non_empty_path(&mut duplicate_paths, &thumbnail_path);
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

            self.conn
                .execute(
                    "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                    params![
                        next_rapid_id,
                        library_id,
                        ContentType::Text,
                        text_value,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        false,
                        insertion_position,
                        now,
                        now,
                        Option::<String>::None,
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
                    "create_text_content_replacing_duplicates",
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

        let now = chrono::Utc::now().timestamp();
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: Result<(i64, HashSet<String>), String> = (|| {
            let mut duplicate_paths = HashSet::new();

            let mut duplicate_stmt = self
                .conn
                .prepare(
                    "SELECT id, image_path, video_path, audio_path, thumbnail_path
                     FROM contents
                     WHERE library_id = ?1
                       AND content_type = ?2
                       AND url_value = ?3",
                )
                .map_err(|e| e.to_string())?;

            let duplicate_rows = duplicate_stmt
                .query_map(params![library_id, ContentType::Url, url_value], |row| {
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
                insert_non_empty_path(&mut duplicate_paths, &image_path);
                insert_non_empty_path(&mut duplicate_paths, &video_path);
                insert_non_empty_path(&mut duplicate_paths, &audio_path);
                insert_non_empty_path(&mut duplicate_paths, &thumbnail_path);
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

            self.conn
                .execute(
                    "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at, url_value, thumbnail_path)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                    params![
                        next_rapid_id,
                        library_id,
                        ContentType::Url,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        false,
                        insertion_position,
                        now,
                        now,
                        url_value,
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
                    "create_url_content_replacing_duplicates",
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

    pub fn get_contents_bulk(&self, library_ids: &[i64]) -> SqliteResult<Vec<Content>> {
        if library_ids.is_empty() {
            return Ok(Vec::new());
        }

        let placeholders = vec!["?"; library_ids.len()].join(", ");
        let sql = format!(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id IN ({})
             ORDER BY library_id ASC, position ASC, id ASC",
            placeholders
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let contents = stmt.query_map(params_from_iter(library_ids.iter().copied()), |row| {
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
            })
        })?;

        contents.collect()
    }

    pub fn get_contents_by_rapid_ids(&self, rapid_ids: &[i64]) -> SqliteResult<Vec<Content>> {
        if rapid_ids.is_empty() {
            return Ok(Vec::new());
        }

        let placeholders = vec!["?"; rapid_ids.len()].join(", ");
        let sql = format!(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE rapid_id IN ({})
             ORDER BY rapid_id ASC, id ASC",
            placeholders
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let contents = stmt.query_map(params_from_iter(rapid_ids.iter().copied()), |row| {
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
            })
        })?;

        contents.collect()
    }

    /// Find a URL content by its url_value, returning the latest matching content.
    /// Returns None if no matching content exists.
    pub fn find_url_content(&self, library_id: i64, url_value: &str) -> SqliteResult<Option<Content>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1 AND content_type = ?2 AND url_value = ?3
             ORDER BY updated_at DESC LIMIT 1",
        )?;
        let mut rows = stmt.query(params![library_id, ContentType::Url, url_value])?;
        match rows.next()? {
            Some(row) => Ok(Some(Content {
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
            })),
            None => Ok(None),
        }
    }

    pub fn get_content(&self, id: i64) -> SqliteResult<Content> {
        self.conn.query_row(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents WHERE id = ?1",
            params![id],
            |row| {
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
                })
            },
        )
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

    pub fn get_contents_by_library(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1
             ORDER BY position",
        )?;

        let contents = stmt.query_map(params![library_id], |row| {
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
            })
        })?;

        contents.collect()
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

    /// Atomically replace a content's media file.
    ///
    /// This method combines file write, database update, and old file cleanup
    /// into a single SQLite transaction to prevent orphan files and data inconsistency.
    ///
    /// # Flow
    /// 1. Validate file size and media type
    /// 2. Write new file to a temporary location
    /// 3. Begin SQLite transaction (BEGIN IMMEDIATE)
    /// 4. Read old content and collect old media path
    /// 5. Update the database row with the new media path
    /// 6. Delete the old media file if it has no other references
    /// 7. Atomically rename the temp file to the final location
    /// 8. Commit the transaction
    ///
    /// On any failure after step 3, the transaction is rolled back and the temp
    /// file is cleaned up.
    pub fn replace_content_media(
        &self,
        content_id: i64,
        file_data: &[u8],
        file_name: Option<&str>,
        media_type: &str,
        app_data_dir: &Path,
    ) -> Result<String, String> {
        // 1. Determine media kind, directory name, size limit, and extension normalizer
        let (dir_name, max_bytes, kind_prefix, extension_fn): (
            &str,
            u64,
            &str,
            fn(Option<&str>) -> &'static str,
        ) = match media_type {
            "image" => (
                CONTENT_IMAGE_DIR_NAME,
                MAX_IMAGE_DATA_URL_FILE_BYTES,
                "content_",
                crate::file_utils::normalize_image_extension,
            ),
            "video" => (
                CONTENT_VIDEO_DIR_NAME,
                MAX_VIDEO_FILE_BYTES,
                "content_video_",
                crate::file_utils::normalize_video_extension,
            ),
            "audio" => (
                CONTENT_AUDIO_DIR_NAME,
                MAX_AUDIO_FILE_BYTES,
                "content_audio_",
                crate::file_utils::normalize_audio_extension,
            ),
            "thumbnail" => (
                PAGE_THUMBNAILS_DIR_NAME,
                MAX_IMAGE_DATA_URL_FILE_BYTES,
                "page_thumb_",
                crate::file_utils::normalize_image_extension,
            ),
            other => {
                return Err(format!(
                    "Invalid media_type '{}'. Supported: image, video, audio, thumbnail",
                    other
                ))
            }
        };

        // 2. Validate file size
        if file_data.is_empty() {
            return Err("File data is empty".to_string());
        }
        if file_data.len() as u64 > max_bytes {
            return Err(format!(
                "File data too large ({} bytes > {} bytes)",
                file_data.len(),
                max_bytes
            ));
        }

        // 3. Ensure the media directory exists
        let media_dir = app_data_dir.join(dir_name);
        fs::create_dir_all(&media_dir)
            .map_err(|e| format!("Failed to create {} directory: {}", dir_name, e))?;

        // 4. Generate filenames (temp + final)
        let extension = extension_fn(file_name);
        let final_filename =
            super::media_store::build_content_media_filename(kind_prefix, extension);
        let final_path = media_dir.join(&final_filename);
        let temp_filename = format!(".tmp_{}", final_filename);
        let temp_path = media_dir.join(&temp_filename);

        // 5. Write new file to temporary location
        fs::write(&temp_path, file_data).map_err(|e| {
            format!(
                "Failed to write temporary file '{}': {}",
                temp_path.display(),
                e
            )
        })?;

        // Closure to clean up temp file on any failure
        let cleanup_temp = || {
            if temp_path.exists() {
                if let Err(e) = fs::remove_file(&temp_path) {
                    eprintln!(
                        "[replace_content_media] Failed to clean up temp file '{}': {}",
                        temp_path.display(),
                        e
                    );
                }
            }
        };

        // 6. Begin SQLite transaction with write lock
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| {
                cleanup_temp();
                format!("Failed to begin transaction: {}", e)
            })?;

        let operation_result: Result<String, String> = (|| {
            // 6a. Read old content to get the current media path
            let old_content = self
                .get_content(content_id)
                .map_err(|e| format!("Failed to read content {}: {}", content_id, e))?;

            let old_path: Option<String> = match media_type {
                "image" => old_content.image_path.clone(),
                "video" => old_content.video_path.clone(),
                "audio" => old_content.audio_path.clone(),
                "thumbnail" => old_content.thumbnail_path.clone(),
                _ => unreachable!(),
            };

            // 6b. Update the database row with the new path
            let final_path_str = final_path.to_string_lossy().to_string();
            let now = chrono::Utc::now().timestamp();

            match media_type {
                "image" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET image_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .map_err(|e| format!("Failed to update content image_path: {}", e))?;
                }
                "video" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET video_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .map_err(|e| format!("Failed to update content video_path: {}", e))?;
                }
                "audio" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET audio_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .map_err(|e| format!("Failed to update content audio_path: {}", e))?;
                }
                "thumbnail" => {
                    self.conn
                        .execute(
                            "UPDATE contents
                         SET thumbnail_path = ?1,
                             content_fingerprint = NULL,
                             updated_at = ?2
                         WHERE id = ?3",
                            params![final_path_str, now, content_id],
                        )
                        .map_err(|e| format!("Failed to update content thumbnail_path: {}", e))?;
                }
                _ => unreachable!(),
            }

            // 6c. Clean up old file if it exists and has no other references.
            // This is best-effort: if it fails we log a warning but don't roll back,
            // since the old file is already unreferenced in the database and the new
            // file is in place.
            if let Some(ref old_path_str) = old_path {
                let trimmed = old_path_str.trim();
                if !trimmed.is_empty() {
                    if let Err(err) =
                        remove_content_image_file_if_unreferenced(self, trimmed, app_data_dir)
                    {
                        eprintln!(
                            "[replace_content_media] Warning: failed to clean up old media \
                             file '{}' for content {}: {}",
                            trimmed, content_id, err
                        );
                    }
                }
            }

            // 6d. Atomically promote temp file to final location
            fs::rename(&temp_path, &final_path).map_err(|e| {
                format!(
                    "Failed to rename temporary file '{}' to final location '{}': {}",
                    temp_path.display(),
                    final_path.display(),
                    e
                )
            })?;

            // 6e. Commit the transaction
            self.conn
                .execute_batch("COMMIT")
                .map_err(|e| format!("Failed to commit transaction: {}", e))?;

            Ok(final_path_str)
        })();

        match operation_result {
            Ok(path) => Ok(path),
            Err(err) => {
                // Roll back any database changes
                let _ = self.conn.execute_batch("ROLLBACK");
                // Clean up temp file
                cleanup_temp();
                Err(err)
            }
        }
    }

    fn has_references_to_image_path(&self, target_path: &Path) -> SqliteResult<bool> {
        self.has_references_to_image_path_except_content(target_path, None)
    }

    fn has_references_to_image_path_except_content(
        &self,
        target_path: &Path,
        excluded_content_id: Option<i64>,
    ) -> SqliteResult<bool> {
        let target_key = crate::file_utils::normalize_path_key(target_path);

        let mut stmt = self.conn.prepare(
            "SELECT id, image_path, video_path, audio_path, thumbnail_path
             FROM contents
             WHERE image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR thumbnail_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })?;

        for row in rows {
            let (content_id, image_path, video_path, audio_path, thumbnail_path) = row?;
            if excluded_content_id.is_some_and(|id| id == content_id) {
                continue;
            }
            if Self::path_matches(&target_key, &image_path)
                || Self::path_matches(&target_key, &video_path)
                || Self::path_matches(&target_key, &audio_path)
                || Self::path_matches(&target_key, &thumbnail_path)
            {
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn path_matches(target_key: &str, path_option: &Option<String>) -> bool {
        path_option
            .as_deref()
            .map(|value| crate::file_utils::normalize_path_key(Path::new(value)) == target_key)
            .unwrap_or(false)
    }

    pub(super) fn collect_library_image_paths(
        &self,
        library_id: i64,
    ) -> SqliteResult<HashSet<String>> {
        let mut paths = HashSet::new();
        let mut stmt = self.conn.prepare(
            "SELECT image_path, video_path, audio_path, thumbnail_path
             FROM contents
             WHERE library_id = ?1
               AND (image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR thumbnail_path IS NOT NULL)",
        )?;
        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;

        for row in rows {
            let (image_path, video_path, audio_path, thumbnail_path) = row?;
            insert_non_empty_path(&mut paths, &image_path);
            insert_non_empty_path(&mut paths, &video_path);
            insert_non_empty_path(&mut paths, &audio_path);
            insert_non_empty_path(&mut paths, &thumbnail_path);
        }

        Ok(paths)
    }

    pub(super) fn cleanup_candidate_image_paths(
        &self,
        target_id: i64,
        operation: &str,
        candidate_paths: HashSet<String>,
        app_data_dir: &Path,
    ) {
        for path in candidate_paths {
            if let Err(err) = remove_content_image_file_if_unreferenced(self, &path, app_data_dir) {
                eprintln!(
                    "[{}] Failed to cleanup image file for id {}: {}",
                    operation, target_id, err
                );
            }
        }
    }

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
            &source_library.library_type,
            &target_library.library_type,
            MediaKind::Image,
            app_data_dir,
            &mut rollback_actions,
        )?;
        let video_path = relocate_moved_content_media_path(
            self,
            &original_content.video_path,
            original_content.id,
            &source_library.library_type,
            &target_library.library_type,
            MediaKind::Video,
            app_data_dir,
            &mut rollback_actions,
        )?;
        let audio_path = relocate_moved_content_media_path(
            self,
            &original_content.audio_path,
            original_content.id,
            &source_library.library_type,
            &target_library.library_type,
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
                "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
                 FROM contents WHERE id = ?1",
                params![new_content_id],
                |row| {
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
                    })
                },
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

    pub(super) fn ensure_content_rapid_ids(&self) -> SqliteResult<()> {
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

    pub(super) fn repair_out_of_range_and_duplicate_rapid_ids(&self) -> SqliteResult<()> {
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

    pub(super) fn create_content_indexes(&self) -> SqliteResult<()> {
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

fn insert_non_empty_path(set: &mut HashSet<String>, path: &Option<String>) {
    if let Some(p) = path {
        if !p.trim().is_empty() {
            set.insert(p.clone());
        }
    }
}

fn collect_content_image_paths(content: &Content) -> HashSet<String> {
    let mut paths = HashSet::new();
    insert_non_empty_path(&mut paths, &content.image_path);
    insert_non_empty_path(&mut paths, &content.video_path);
    insert_non_empty_path(&mut paths, &content.audio_path);
    insert_non_empty_path(&mut paths, &content.thumbnail_path);

    paths
}

#[derive(Clone, Copy)]
enum MediaKind {
    Image,
    Video,
    Audio,
}

enum MediaRelocationRollbackAction {
    DeleteCopiedPath {
        copied_path: PathBuf,
    },
    RestoreMovedPath {
        original_path: PathBuf,
        moved_path: PathBuf,
    },
}

fn media_dir_name_for_library_type(
    library_type: &str,
    media_kind: MediaKind,
) -> Option<&'static str> {
    match (library_type, media_kind) {
        ("clipboard", MediaKind::Image) => Some("clipboard_images"),
        ("clipboard", MediaKind::Video) => Some("clipboard_videos"),
        ("clipboard", MediaKind::Audio) => Some("clipboard_audios"),
        ("custom", MediaKind::Image) => Some(CONTENT_IMAGE_DIR_NAME),
        ("custom", MediaKind::Video) => Some(CONTENT_VIDEO_DIR_NAME),
        ("custom", MediaKind::Audio) => Some(CONTENT_AUDIO_DIR_NAME),
        _ => None,
    }
}

fn relocate_moved_content_media_path(
    db: &Database,
    original_path: &Option<String>,
    moving_content_id: i64,
    source_library_type: &str,
    target_library_type: &str,
    media_kind: MediaKind,
    app_data_dir: &Path,
    rollback_actions: &mut Vec<MediaRelocationRollbackAction>,
) -> Result<Option<String>, String> {
    let Some(raw_path) = original_path.as_deref() else {
        return Ok(None);
    };
    if raw_path.trim().is_empty() {
        return Ok(original_path.clone());
    }

    let Some(source_dir_name) = media_dir_name_for_library_type(source_library_type, media_kind)
    else {
        return Ok(original_path.clone());
    };
    let Some(target_dir_name) = media_dir_name_for_library_type(target_library_type, media_kind)
    else {
        return Ok(original_path.clone());
    };
    if source_dir_name == target_dir_name {
        return Ok(original_path.clone());
    }

    let canonical_source_path = match fs::canonicalize(raw_path) {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(original_path.clone()),
        Err(err) => {
            return Err(format!(
                "Failed to resolve media path '{}' before library move: {}",
                raw_path, err
            ));
        }
    };

    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if !super::media_store::is_allowed_content_image_path(
        &canonical_source_path,
        &canonical_app_data_dir,
    ) {
        return Ok(original_path.clone());
    }

    let expected_source_dir = canonical_app_data_dir.join(source_dir_name);
    if !canonical_source_path.starts_with(&expected_source_dir) {
        return Ok(original_path.clone());
    }

    let target_dir = app_data_dir.join(target_dir_name);
    fs::create_dir_all(&target_dir).map_err(|err| {
        format!(
            "Failed to create target media directory '{}' during library move: {}",
            target_dir.display(),
            err
        )
    })?;

    let destination_path = build_unique_destination_path(&target_dir, &canonical_source_path);
    let has_other_references = db
        .has_references_to_image_path_except_content(
            &canonical_source_path,
            Some(moving_content_id),
        )
        .map_err(|e| e.to_string())?;

    if has_other_references {
        fs::copy(&canonical_source_path, &destination_path).map_err(|err| {
            format!(
                "Failed to copy shared media '{}' to '{}' during library move: {}",
                canonical_source_path.display(),
                destination_path.display(),
                err
            )
        })?;
        rollback_actions.push(MediaRelocationRollbackAction::DeleteCopiedPath {
            copied_path: destination_path.clone(),
        });
    } else {
        move_file_with_fallback(&canonical_source_path, &destination_path)?;
        rollback_actions.push(MediaRelocationRollbackAction::RestoreMovedPath {
            original_path: canonical_source_path,
            moved_path: destination_path.clone(),
        });
    }

    Ok(Some(destination_path.to_string_lossy().to_string()))
}

fn build_unique_destination_path(target_dir: &Path, source_path: &Path) -> PathBuf {
    let file_name = source_path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| format!("moved_{}", chrono::Utc::now().timestamp_millis()));
    let file_path = Path::new(&file_name);
    let stem = file_path
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "moved".to_string());
    let extension = file_path
        .extension()
        .map(|value| value.to_string_lossy().to_string());

    let mut counter: u64 = 0;
    loop {
        let candidate_name = if counter == 0 {
            file_name.clone()
        } else if let Some(ext) = extension.as_deref() {
            format!("{}_{}.{}", stem, counter, ext)
        } else {
            format!("{}_{}", stem, counter)
        };

        let candidate_path = target_dir.join(candidate_name);
        if !candidate_path.exists() {
            return candidate_path;
        }
        counter += 1;
    }
}

fn move_file_with_fallback(source_path: &Path, destination_path: &Path) -> Result<(), String> {
    match fs::rename(source_path, destination_path) {
        Ok(_) => Ok(()),
        Err(rename_error) => {
            fs::copy(source_path, destination_path).map_err(|copy_error| {
                format!(
                    "Failed to move media '{}' to '{}': rename error: {}, copy fallback error: {}",
                    source_path.display(),
                    destination_path.display(),
                    rename_error,
                    copy_error
                )
            })?;
            fs::remove_file(source_path).map_err(|remove_error| {
                let _ = fs::remove_file(destination_path);
                format!(
                    "Failed to remove source media '{}' after copy fallback while moving to '{}': {}",
                    source_path.display(),
                    destination_path.display(),
                    remove_error
                )
            })?;
            Ok(())
        }
    }
}

fn rollback_media_relocation(actions: &[MediaRelocationRollbackAction]) {
    for action in actions.iter().rev() {
        match action {
            MediaRelocationRollbackAction::DeleteCopiedPath { copied_path } => {
                if let Err(err) = fs::remove_file(copied_path) {
                    if err.kind() != std::io::ErrorKind::NotFound {
                        eprintln!(
                            "[move_content_to_library] Failed to rollback copied media '{}': {}",
                            copied_path.display(),
                            err
                        );
                    }
                }
            }
            MediaRelocationRollbackAction::RestoreMovedPath {
                original_path,
                moved_path,
            } => {
                if !moved_path.exists() {
                    continue;
                }
                if let Some(parent_dir) = original_path.parent() {
                    if let Err(err) = fs::create_dir_all(parent_dir) {
                        eprintln!(
                            "[move_content_to_library] Failed to recreate rollback directory '{}': {}",
                            parent_dir.display(),
                            err
                        );
                        continue;
                    }
                }
                if let Err(err) = move_file_with_fallback(moved_path, original_path) {
                    eprintln!(
                        "[move_content_to_library] Failed to rollback moved media '{}' -> '{}': {}",
                        moved_path.display(),
                        original_path.display(),
                        err
                    );
                }
            }
        }
    }
}

pub(super) fn remove_content_image_file_if_unreferenced(
    db: &Database,
    image_path: &str,
    app_data_dir: &Path,
) -> Result<(), String> {
    let raw_path = image_path.trim();
    if raw_path.is_empty() {
        return Ok(());
    }

    let canonical_image_path = match fs::canonicalize(raw_path) {
        Ok(path) => path,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(err) => {
            return Err(format!(
                "Failed to resolve image path '{}': {}",
                raw_path, err
            ));
        }
    };

    let canonical_app_data_dir =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    if !super::media_store::is_allowed_content_image_path(
        &canonical_image_path,
        &canonical_app_data_dir,
    ) {
        return Ok(());
    }

    if db
        .has_references_to_image_path(&canonical_image_path)
        .map_err(|e| e.to_string())?
    {
        return Ok(());
    }

    match fs::remove_file(&canonical_image_path) {
        Ok(_) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!(
            "Failed to remove unreferenced content image '{}': {}",
            canonical_image_path.display(),
            err
        )),
    }
}

fn validate_media_path(path: &str, app_data_dir: &Path) -> Result<String, String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("Media path is empty".to_string());
    }

    let canonical_path =
        fs::canonicalize(path).map_err(|e| format!("Failed to resolve media path: {}", e))?;
    let canonical_app_data =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());

    if !super::media_store::is_allowed_content_image_path(&canonical_path, &canonical_app_data) {
        return Err("Media path is outside allowed directories".to_string());
    }

    Ok(canonical_path.to_string_lossy().to_string())
}

fn validate_content_media_paths(
    input: &CreateContentInput,
    app_data_dir: &Path,
) -> Result<(), String> {
    match ContentType::from_str(&input.content_type) {
        Ok(ContentType::Image) => {
            if let Some(ref path) = input.image_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        Ok(ContentType::Video) => {
            if let Some(ref path) = input.video_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        Ok(ContentType::Audio) => {
            if let Some(ref path) = input.audio_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        Ok(ContentType::Url) => {
            if let Some(ref path) = input.thumbnail_path {
                validate_media_path(path, app_data_dir)?;
            }
        }
        _ => {}
    }
    Ok(())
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

pub async fn get_contents(app_handle: AppHandle, library_id: i64) -> Result<Vec<Content>, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_contents(library_id).map_err(|error| {
            format!(
                "Failed to get contents for library {}: {}",
                library_id, error
            )
        })
    })
}

pub async fn get_contents_bulk(
    app_handle: AppHandle,
    input: GetContentsBulkInput,
) -> Result<Vec<Content>, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_contents_bulk(&input.library_ids)
            .map_err(|error| format!("Failed to get contents in bulk: {}", error))
    })
}

/// Find a URL content by its url_value in a specific library, returning the
/// latest matching content. Used to resolve stale content_ids in fire-and-forget
/// clipboard thumbnail tasks after content deduplication.
pub fn find_url_content(app_handle: &AppHandle, library_id: i64, url_value: &str) -> Result<Option<Content>, String> {
    crate::database::with_database(app_handle, |db| {
        db.find_url_content(library_id, url_value)
            .map_err(|e| format!("Failed to find URL content: {}", e))
    })
}

pub async fn get_content(app_handle: AppHandle, id: i64) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_content(id)
            .map_err(|error| format!("Failed to get content {}: {}", id, error))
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

pub async fn move_content_to_library(
    app_handle: AppHandle,
    input: MoveContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        let moved_content = db.move_content_to_library(input, &app_data_dir)?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            moved_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(moved_content.id)
            .map_err(|error| format!("Failed to read moved content: {}", error))
    })
}

pub async fn replace_content_media(
    app_handle: AppHandle,
    input: crate::database::ReplaceContentMediaInput,
) -> Result<String, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.replace_content_media(
            input.content_id,
            &input.file_data,
            input.file_name.as_deref(),
            &input.media_type,
            &app_data_dir,
        )
    })
}

pub async fn update_content_thumbnail(
    app_handle: AppHandle,
    input: crate::database::UpdateContentThumbnailInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        let existing = db.get_content(input.id).map_err(|e| e.to_string())?;
        if existing.content_type != ContentType::Url {
            return Err("Content is not a URL type".to_string());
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
        ).map_err(|e| e.to_string())?;
        db.cleanup_candidate_image_paths(
            input.id,
            "update_content_thumbnail",
            candidate_paths,
            &app_data_dir,
        );
        db.get_content(input.id).map_err(|e| e.to_string())
    })
}
