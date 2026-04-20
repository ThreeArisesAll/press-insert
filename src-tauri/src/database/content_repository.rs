use super::*;

impl Database {
    pub fn create_content(&self, input: CreateContentInput) -> SqliteResult<Content> {
        let normalized_content_type = normalize_content_type(&input.content_type)?;
        let text_value = if normalized_content_type.is_text() {
            Some(require_non_empty_text("text_value", &input.text_value)?)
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
        let note_text = if normalized_content_type.is_media() {
            normalize_optional_non_empty_text("note_text", &input.note_text)?
        } else {
            None
        };
        let note_image_path = if normalized_content_type.is_text() {
            normalize_optional_non_empty_text("note_image_path", &input.note_image_path)?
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
                 SET position = position + 1, updated_at = ?1
                 WHERE library_id = ?2 AND position >= ?3",
                params![now, input.library_id, insertion_position],
            )?;

            let next_display_id: i64 = self.conn.query_row(
                "SELECT COALESCE(MAX(display_id), 0) + 1 FROM contents",
                [],
                |row| row.get(0),
            )?;

            self.conn.execute(
                "INSERT INTO contents (display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    next_display_id,
                    input.library_id,
                    normalized_content_type,
                    text_value,
                    image_path,
                    video_path,
                    audio_path,
                    note_text,
                    note_image_path,
                    false,
                    insertion_position,
                    now,
                    now,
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
            "SELECT id, display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
             FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC",
        )?;

        let contents = stmt.query_map(params![library_id], |row| {
            Ok(Content {
                id: row.get(0)?,
                display_id: row.get(1)?,
                library_id: row.get(2)?,
                content_type: row.get(3)?,
                text_value: row.get(4)?,
                image_path: row.get(5)?,
                video_path: row.get(6)?,
                audio_path: row.get(7)?,
                note_text: row.get(8)?,
                note_image_path: row.get(9)?,
                tags: parse_tags_json(
                    &row.get::<_, Option<String>>(10)?
                        .unwrap_or_else(|| "[]".to_string()),
                ),
                is_starred: row.get::<_, i32>(11)? == 1,
                position: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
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

        let now = chrono::Utc::now().timestamp();
        self.conn
            .execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(|e| e.to_string())?;

        let operation_result: Result<(i64, HashSet<String>), String> = (|| {
            let mut duplicate_paths = HashSet::new();

            let mut duplicate_stmt = self
                .conn
                .prepare(
                    "SELECT id, image_path, video_path, audio_path, note_image_path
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
                let (id, image_path, video_path, audio_path, note_image_path) =
                    row.map_err(|e| e.to_string())?;
                duplicate_ids.push(id);
                insert_non_empty_path(&mut duplicate_paths, &image_path);
                insert_non_empty_path(&mut duplicate_paths, &video_path);
                insert_non_empty_path(&mut duplicate_paths, &audio_path);
                insert_non_empty_path(&mut duplicate_paths, &note_image_path);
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
                     SET position = position + 1, updated_at = ?1
                     WHERE library_id = ?2 AND position >= ?3",
                    params![now, library_id, insertion_position],
                )
                .map_err(|e| e.to_string())?;

            let next_display_id: i64 = self
                .conn
                .query_row(
                    "SELECT COALESCE(MAX(display_id), 0) + 1 FROM contents",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;

            self.conn
                .execute(
                    "INSERT INTO contents (display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, is_starred, position, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        next_display_id,
                        library_id,
                        ContentType::Text,
                        text_value,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        Option::<String>::None,
                        false,
                        insertion_position,
                        now,
                        now,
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

    pub fn get_contents_bulk(&self, library_ids: &[i64]) -> SqliteResult<Vec<Content>> {
        if library_ids.is_empty() {
            return Ok(Vec::new());
        }

        let placeholders = vec!["?"; library_ids.len()].join(", ");
        let sql = format!(
            "SELECT id, display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
             FROM contents
             WHERE library_id IN ({})
             ORDER BY library_id ASC, position ASC, id ASC",
            placeholders
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let contents = stmt.query_map(params_from_iter(library_ids.iter().copied()), |row| {
            Ok(Content {
                id: row.get(0)?,
                display_id: row.get(1)?,
                library_id: row.get(2)?,
                content_type: row.get(3)?,
                text_value: row.get(4)?,
                image_path: row.get(5)?,
                video_path: row.get(6)?,
                audio_path: row.get(7)?,
                note_text: row.get(8)?,
                note_image_path: row.get(9)?,
                tags: parse_tags_json(
                    &row.get::<_, Option<String>>(10)?
                        .unwrap_or_else(|| "[]".to_string()),
                ),
                is_starred: row.get::<_, i32>(11)? == 1,
                position: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        })?;

        contents.collect()
    }

    pub fn get_contents_by_display_ids(&self, display_ids: &[i64]) -> SqliteResult<Vec<Content>> {
        if display_ids.is_empty() {
            return Ok(Vec::new());
        }

        let placeholders = vec!["?"; display_ids.len()].join(", ");
        let sql = format!(
            "SELECT id, display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
             FROM contents
             WHERE display_id IN ({})
             ORDER BY display_id ASC, id ASC",
            placeholders
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let contents = stmt.query_map(params_from_iter(display_ids.iter().copied()), |row| {
            Ok(Content {
                id: row.get(0)?,
                display_id: row.get(1)?,
                library_id: row.get(2)?,
                content_type: row.get(3)?,
                text_value: row.get(4)?,
                image_path: row.get(5)?,
                video_path: row.get(6)?,
                audio_path: row.get(7)?,
                note_text: row.get(8)?,
                note_image_path: row.get(9)?,
                tags: parse_tags_json(
                    &row.get::<_, Option<String>>(10)?
                        .unwrap_or_else(|| "[]".to_string()),
                ),
                is_starred: row.get::<_, i32>(11)? == 1,
                position: row.get(12)?,
                created_at: row.get(13)?,
                updated_at: row.get(14)?,
            })
        })?;

        contents.collect()
    }

    pub fn get_content(&self, id: i64) -> SqliteResult<Content> {
        self.conn.query_row(
            "SELECT id, display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
             FROM contents WHERE id = ?1",
            params![id],
            |row| {
                Ok(Content {
                    id: row.get(0)?,
                    display_id: row.get(1)?,
                    library_id: row.get(2)?,
                    content_type: row.get(3)?,
                    text_value: row.get(4)?,
                    image_path: row.get(5)?,
                    video_path: row.get(6)?,
                    audio_path: row.get(7)?,
                    note_text: row.get(8)?,
                    note_image_path: row.get(9)?,
                    tags: parse_tags_json(
                        &row.get::<_, Option<String>>(10)?
                            .unwrap_or_else(|| "[]".to_string()),
                    ),
                    is_starred: row.get::<_, i32>(11)? == 1,
                    position: row.get(12)?,
                    created_at: row.get(13)?,
                    updated_at: row.get(14)?,
                })
            },
        )
    }

    pub fn update_content(&self, input: UpdateContentInput) -> SqliteResult<Content> {
        let existing = self.get_content(input.id)?;
        let (text_value, image_path, video_path, audio_path, note_text, note_image_path) =
            match existing.content_type {
                ContentType::Text => (
                    Some(require_non_empty_text("text_value", &input.text_value)?),
                    None,
                    None,
                    None,
                    None,
                    normalize_optional_non_empty_text("note_image_path", &input.note_image_path)?,
                ),
                ContentType::Image => (
                    None,
                    Some(require_non_empty_text("image_path", &input.image_path)?),
                    None,
                    None,
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                ),
                ContentType::Video => (
                    None,
                    None,
                    Some(require_non_empty_text("video_path", &input.video_path)?),
                    None,
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                ),
                ContentType::Audio => (
                    None,
                    None,
                    None,
                    Some(require_non_empty_text("audio_path", &input.audio_path)?),
                    normalize_optional_non_empty_text("note_text", &input.note_text)?,
                    None,
                ),
            };

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents
             SET text_value = ?1,
                 image_path = ?2,
                 video_path = ?3,
                 audio_path = ?4,
                 note_text = ?5,
                 note_image_path = ?6,
                 content_fingerprint = NULL,
                 updated_at = ?7
             WHERE id = ?8",
            params![
                text_value,
                image_path,
                video_path,
                audio_path,
                note_text,
                note_image_path,
                now,
                input.id
            ],
        )?;

        self.get_content(input.id)
    }

    pub fn set_content_tags(&self, input: UpdateContentTagsInput) -> SqliteResult<Content> {
        let normalized_tags = normalize_tags(&input.tags);
        let tags_json = serde_json::to_string(&normalized_tags).map_err(|_| {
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

        self.get_content(input.id)
    }

    pub fn update_content_position(&self, input: UpdateContentPositionInput) -> SqliteResult<()> {
        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3",
            params![input.position, now, input.id],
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

        let now = chrono::Utc::now().timestamp();
        let tx = self.conn.unchecked_transaction()?;

        for item in input.positions {
            let affected_rows = tx.execute(
                "UPDATE contents
                 SET position = ?1, updated_at = ?2
                 WHERE id = ?3 AND library_id = ?4",
                params![item.position, now, item.id, input.library_id],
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

    fn has_references_to_image_path(&self, target_path: &Path) -> SqliteResult<bool> {
        let target_key = crate::file_utils::normalize_path_key(target_path);

        let mut stmt = self.conn.prepare(
            "SELECT image_path, video_path, audio_path, note_image_path
             FROM contents
             WHERE image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR note_image_path IS NOT NULL",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })?;

        for row in rows {
            let (image_path, video_path, audio_path, note_image_path) = row?;
            if Self::path_matches(&target_key, &image_path)
                || Self::path_matches(&target_key, &video_path)
                || Self::path_matches(&target_key, &audio_path)
                || Self::path_matches(&target_key, &note_image_path)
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
            "SELECT image_path, video_path, audio_path, note_image_path
             FROM contents
             WHERE library_id = ?1
               AND (image_path IS NOT NULL OR video_path IS NOT NULL OR audio_path IS NOT NULL OR note_image_path IS NOT NULL)",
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
            let (image_path, video_path, audio_path, note_image_path) = row?;
            insert_non_empty_path(&mut paths, &image_path);
            insert_non_empty_path(&mut paths, &video_path);
            insert_non_empty_path(&mut paths, &audio_path);
            insert_non_empty_path(&mut paths, &note_image_path);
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

    pub fn move_content_to_library(&self, input: MoveContentInput) -> SqliteResult<Content> {
        let now = chrono::Utc::now().timestamp();
        let original_content = self.get_content(input.content_id)?;

        if original_content.library_id == input.new_library_id {
            return Ok(original_content);
        }

        let original_position = original_content.position;
        let original_library_id = original_content.library_id;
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
             SET position = position + 1, updated_at = ?1
             WHERE library_id = ?2 AND position >= ?3",
            params![now, input.new_library_id, insertion_position],
        )?;

        tx.execute(
            "DELETE FROM contents WHERE id = ?1",
            params![input.content_id],
        )?;

        tx.execute(
            "UPDATE contents SET position = position - 1, updated_at = ?1
             WHERE library_id = ?2 AND position > ?3",
            params![now, original_library_id, original_position],
        )?;

        let tags_json =
            serde_json::to_string(&original_content.tags).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
        "INSERT INTO contents (display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
                original_content.display_id,
                input.new_library_id,
                original_content.content_type,
                original_content.text_value,
                original_content.image_path,
                original_content.video_path,
                original_content.audio_path,
                original_content.note_text,
            original_content.note_image_path,
            tags_json,
            original_content.is_starred,
            insertion_position,
            now,
            now,
        ],
    )?;

        let new_content_id = tx.last_insert_rowid();
        let new_content = tx.query_row(
            "SELECT id, display_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, note_image_path, tags, is_starred, position, created_at, updated_at
             FROM contents WHERE id = ?1",
            params![new_content_id],
            |row| {
                Ok(Content {
                    id: row.get(0)?,
                    display_id: row.get(1)?,
                    library_id: row.get(2)?,
                    content_type: row.get(3)?,
                    text_value: row.get(4)?,
                    image_path: row.get(5)?,
                    video_path: row.get(6)?,
                    audio_path: row.get(7)?,
                    note_text: row.get(8)?,
                    note_image_path: row.get(9)?,
                    tags: parse_tags_json(
                        &row.get::<_, Option<String>>(10)?
                            .unwrap_or_else(|| "[]".to_string()),
                    ),
                    is_starred: row.get::<_, i32>(11)? == 1,
                    position: row.get(12)?,
                    created_at: row.get(13)?,
                    updated_at: row.get(14)?,
                })
            },
        )?;

        tx.commit()?;
        Ok(new_content)
    }

    pub(super) fn ensure_content_display_ids(&self) -> SqliteResult<()> {
        let mut row_stmt = self.conn.prepare(
            "SELECT id, display_id
             FROM contents
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows: Vec<(i64, Option<i64>)> = row_stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqliteResult<Vec<(i64, Option<i64>)>>>()?;

        let mut seen_display_ids: HashSet<i64> = HashSet::new();
        let mut max_display_id = 0_i64;
        let mut pending_assignments: Vec<i64> = Vec::new();

        for (content_id, current_display_id) in &rows {
            match current_display_id {
                Some(value) if *value > 0 && seen_display_ids.insert(*value) => {
                    if *value > max_display_id {
                        max_display_id = *value;
                    }
                }
                _ => pending_assignments.push(*content_id),
            }
        }

        let mut next_display_id = if seen_display_ids.is_empty() {
            1
        } else {
            max_display_id + 1
        };

        for content_id in pending_assignments {
            while seen_display_ids.contains(&next_display_id) {
                next_display_id += 1;
            }
            self.conn.execute(
                "UPDATE contents SET display_id = ?1 WHERE id = ?2",
                params![next_display_id, content_id],
            )?;
            seen_display_ids.insert(next_display_id);
            next_display_id += 1;
        }

        Ok(())
    }

    pub(super) fn create_content_indexes(&self) -> SqliteResult<()> {
        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_library_display_id", [])?;
        self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_display_id
             ON contents(display_id)",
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
    insert_non_empty_path(&mut paths, &content.note_image_path);
    paths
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

pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        let created_content = db
            .create_content(input)
            .map_err(|error| error.to_string())?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            created_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(created_content.id)
            .map_err(|error| error.to_string())
    })
}

pub async fn get_contents(app_handle: AppHandle, library_id: i64) -> Result<Vec<Content>, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_contents(library_id)
            .map_err(|error| error.to_string())
    })
}

pub async fn get_contents_bulk(
    app_handle: AppHandle,
    input: GetContentsBulkInput,
) -> Result<Vec<Content>, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_contents_bulk(&input.library_ids)
            .map_err(|error| error.to_string())
    })
}

pub async fn get_content(app_handle: AppHandle, id: i64) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.get_content(id).map_err(|error| error.to_string())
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
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.set_content_tags(input)
            .map_err(|error| error.to_string())
    })
}

pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_position(input)
            .map_err(|error| error.to_string())
    })
}

pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_contents_positions(input)
            .map_err(|error| error.to_string())
    })
}

pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_starred(input)
            .map_err(|error| error.to_string())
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

pub async fn move_content_to_library(
    app_handle: AppHandle,
    input: MoveContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        let moved_content = db
            .move_content_to_library(input)
            .map_err(|error| error.to_string())?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            moved_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(moved_content.id)
            .map_err(|error| error.to_string())
    })
}
