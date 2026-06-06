//! Read-only query functions for content records.
//!
//! This module contains all database query methods that only read content data,
//! without modifying any records.

use crate::database::*;

fn row_to_content(row: &rusqlite::Row) -> rusqlite::Result<Content> {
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
}

impl Database {
    pub fn get_contents(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC",
        )?;

        let contents = stmt.query_map(params![library_id], |row| row_to_content(row))?;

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
        let contents = stmt.query_map(
            rusqlite::params_from_iter(library_ids.iter().copied()),
            |row| row_to_content(row),
        )?;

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
        let contents = stmt.query_map(
            rusqlite::params_from_iter(rapid_ids.iter().copied()),
            |row| row_to_content(row),
        )?;

        contents.collect()
    }

    /// Find a URL content by its url_value, returning the latest matching content.
    /// Returns None if no matching content exists.
    pub fn find_url_content(
        &self,
        library_id: i64,
        url_value: &str,
    ) -> SqliteResult<Option<Content>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1 AND content_type = ?2 AND url_value = ?3
             ORDER BY id DESC LIMIT 1",
        )?;
        let mut rows = stmt.query(params![library_id, ContentType::Url, url_value])?;
        match rows.next()? {
            Some(row) => Ok(Some(row_to_content(row)?)),
            None => Ok(None),
        }
    }

    pub fn get_content(&self, id: i64) -> SqliteResult<Content> {
        self.conn.query_row(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents WHERE id = ?1",
            params![id],
            |row| row_to_content(row),
        )
    }

    pub fn get_contents_by_library(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1
             ORDER BY position",
        )?;

        let contents = stmt.query_map(params![library_id], |row| row_to_content(row))?;

        contents.collect()
    }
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
pub fn find_url_content(
    app_handle: &AppHandle,
    library_id: i64,
    url_value: &str,
) -> Result<Option<Content>, String> {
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
