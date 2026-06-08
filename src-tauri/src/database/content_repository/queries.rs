//! Read-only query functions for content records.
//!
//! This module contains all database query methods that only read content data,
//! without modifying any records.

use crate::database::*;
use super::CONTENT_SELECT_COLUMNS;
use crate::database::types::{ContentId, LibraryId};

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
        file_path: None, // reserved for future Pdf support; column not yet in schema
    })
}

impl Database {
    pub fn get_contents(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {CONTENT_SELECT_COLUMNS}
             FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC"
        ))?;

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
            "SELECT {CONTENT_SELECT_COLUMNS}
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
            "SELECT {CONTENT_SELECT_COLUMNS}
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
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {CONTENT_SELECT_COLUMNS}
             FROM contents
             WHERE library_id = ?1 AND content_type = ?2 AND url_value = ?3
             ORDER BY id DESC LIMIT 1"
        ))?;
        let mut rows = stmt.query(params![library_id, ContentType::Url, url_value])?;
        match rows.next()? {
            Some(row) => Ok(Some(row_to_content(row)?)),
            None => Ok(None),
        }
    }

    pub fn get_content(&self, id: i64) -> SqliteResult<Content> {
        self.conn.query_row(
            &format!("SELECT {CONTENT_SELECT_COLUMNS} FROM contents WHERE id = ?1"),
            params![id],
            |row| row_to_content(row),
        )
    }

    pub fn get_contents_by_library(&self, library_id: i64) -> SqliteResult<Vec<Content>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {CONTENT_SELECT_COLUMNS}
             FROM contents
             WHERE library_id = ?1
             ORDER BY position"
        ))?;

        let contents = stmt.query_map(params![library_id], |row| row_to_content(row))?;

        contents.collect()
    }

    /// Count custom libraries (for export).
    pub fn count_custom_libraries(&self) -> SqliteResult<usize> {
        self.conn.query_row(
            "SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'",
            [],
            |row| row.get(0),
        )
    }

    /// Count contents in custom libraries (for export).
    pub fn count_custom_contents(&self) -> SqliteResult<usize> {
        self.conn.query_row(
            "SELECT COUNT(*)
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'",
            [],
            |row| row.get(0),
        )
    }

    /// Get custom libraries with their metadata (for export).
    pub fn get_custom_libraries_for_export(&self) -> SqliteResult<Vec<(i64, String, i64, i64, i64)>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, position, created_at, updated_at
             FROM libraries
             WHERE library_type = 'custom'
             ORDER BY position ASC, id ASC",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })?;

        rows.collect()
    }

    /// Get contents for export by library ID (for export).
    pub fn get_contents_for_export(&self, library_id: i64) -> SqliteResult<Vec<(i64, String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, i32, i64, i64, i64, Option<String>, Option<String>)>> {
        let mut stmt = self.conn.prepare(
            "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
             FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC",
        )?;

        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, i32>(8)?,
                row.get::<_, i64>(9)?,
                row.get::<_, i64>(10)?,
                row.get::<_, i64>(11)?,
                row.get::<_, Option<String>>(12)?,
                row.get::<_, Option<String>>(13)?,
            ))
        })?;

        rows.collect()
    }

    /// Get contents for bundle export by library ID (for bundle export).
    pub fn get_contents_for_bundle_export(&self, library_id: i64) -> SqliteResult<Vec<(i64, String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, i32, i64, i64, i64)>> {
        let mut stmt = self.conn.prepare(
            "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at
             FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC",
        )?;

        let rows = stmt.query_map(params![library_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, i32>(8)?,
                row.get::<_, i64>(9)?,
                row.get::<_, i64>(10)?,
                row.get::<_, i64>(11)?,
            ))
        })?;

        rows.collect()
    }
}

pub async fn get_contents(app_handle: AppHandle, library_id: LibraryId) -> Result<Vec<Content>, String> {
    crate::database::with_database_read(&app_handle, |db| {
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
    crate::database::with_database_read(&app_handle, |db| {
        db.get_contents_bulk(&input.library_ids)
            .map_err(|error| format!("Failed to get contents in bulk: {}", error))
    })
}

pub async fn get_content(app_handle: AppHandle, id: ContentId) -> Result<Content, String> {
    crate::database::with_database_read(&app_handle, |db| {
        db.get_content(id)
            .map_err(|error| format!("Failed to get content {}: {}", id, error))
    })
}
