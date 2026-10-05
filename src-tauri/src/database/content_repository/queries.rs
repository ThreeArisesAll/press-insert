//! Read-only query functions for content records.
//!
//! This module contains all database query methods that only read content data,
//! without modifying any records.

use super::CONTENT_SELECT_COLUMNS;
use crate::database::*;
use crate::insert_types::RapidToken;
use rusqlite::OptionalExtension;

fn row_to_content(row: &rusqlite::Row) -> rusqlite::Result<Content> {
    Ok(Content {
        id: row.get(0)?,
        rapid_id: row.get(1)?,
        library_id: row.get(2)?,
        content_type: row.get(3)?,
        text_value: row.get(4)?,
        file_path: row.get(5)?,
        note_text: row.get(6)?,
        tags: parse_tags_json(&row.get::<_, String>(7)?),
        is_starred: row.get::<_, i32>(8)? == 1,
        position: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        url_value: row.get(12)?,
        thumbnail_path: row.get(13)?,
        rapid_alias: row.get(14)?,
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

        let contents = stmt.query_map(params![library_id], row_to_content)?;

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
            row.get(0)
        })?;
        ids.collect()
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
            row_to_content,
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
            row_to_content,
        )?;

        contents.collect()
    }

    pub fn get_contents_by_tokens(&self, tokens: &[RapidToken]) -> SqliteResult<Vec<Content>> {
        let ids: Vec<i64> = tokens
            .iter()
            .filter_map(|t| match t {
                RapidToken::Id(id) => Some(*id),
                _ => None,
            })
            .collect();
        let aliases: Vec<String> = tokens
            .iter()
            .filter_map(|t| match t {
                RapidToken::Alias(a) => Some(a.to_lowercase()),
                _ => None,
            })
            .collect();

        let mut contents = Vec::new();
        if !ids.is_empty() {
            contents.extend(self.get_contents_by_rapid_ids(&ids)?);
        }
        if !aliases.is_empty() {
            let placeholders = vec!["?"; aliases.len()].join(", ");
            let sql = format!(
                "SELECT {CONTENT_SELECT_COLUMNS}
                 FROM contents
                 WHERE LOWER(rapid_alias) IN ({})
                 ORDER BY rapid_id ASC, id ASC",
                placeholders
            );
            let mut stmt = self.conn.prepare(&sql)?;
            let alias_contents = stmt.query_map(
                rusqlite::params_from_iter(aliases.iter().map(|s| s.as_str())),
                row_to_content,
            )?;
            contents.extend(alias_contents.collect::<SqliteResult<Vec<_>>>()?);
        }
        Ok(contents)
    }

    /// Find a URL content by its url_value, returning the latest matching content.
    /// Returns None if no matching content exists.
    pub fn find_url_content(
        &self,
        library_id: i64,
        url_value: &str,
    ) -> SqliteResult<Option<Content>> {
        self.conn
            .query_row(
                &format!(
                    "SELECT {CONTENT_SELECT_COLUMNS} FROM contents
                     WHERE library_id = ?1 AND content_type = ?2 AND url_value = ?3
                     ORDER BY id DESC LIMIT 1"
                ),
                params![library_id, ContentType::Url, url_value],
                row_to_content,
            )
            .optional()
    }

    pub fn get_content(&self, id: i64) -> SqliteResult<Content> {
        self.conn.query_row(
            &format!("SELECT {CONTENT_SELECT_COLUMNS} FROM contents WHERE id = ?1"),
            params![id],
            row_to_content,
        )
    }

    /// All exported metadata comes from one committed SQLite read snapshot.
    /// Owned rows leave the connection before media I/O and ZIP compression.
    pub(crate) fn custom_export_snapshot(&self) -> SqliteResult<Vec<(Library, Vec<Content>)>> {
        let tx = self.conn.unchecked_transaction()?;
        let libraries: Vec<_> = self
            .get_libraries()?
            .into_iter()
            .filter(|l| l.library_type == LibraryType::Custom)
            .collect();
        #[cfg(test)]
        AFTER_EXPORT_LIBRARIES.with(|hook| {
            if let Some(hook) = hook.borrow_mut().take() {
                hook();
            }
        });
        let snapshot = libraries
            .into_iter()
            .map(|library| {
                let contents = self.get_contents(library.id)?;
                Ok((library, contents))
            })
            .collect::<SqliteResult<Vec<_>>>()?;
        tx.commit()?;
        Ok(snapshot)
    }
}

#[cfg(test)]
thread_local! { static AFTER_EXPORT_LIBRARIES: std::cell::RefCell<Option<Box<dyn FnOnce()>>> = const { std::cell::RefCell::new(None) }; }

#[cfg(test)]
mod export_snapshot_tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    #[test]
    fn multi_connection_export_keeps_one_state_across_moves_deletes_and_renames() {
        let dir = tempfile::tempdir().unwrap();
        let mut databases =
            crate::database::db::test_file_databases(&dir.path().join("db.sqlite"), 2);
        let reader = databases.remove(0);
        let writer = databases.remove(0);
        let a = writer
            .create_library(
                CreateLibraryInput {
                    name: "A".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let b = writer
            .create_library(
                CreateLibraryInput {
                    name: "B".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )
            .unwrap();
        let input = |text: &str| CreateContentInput {
            library_id: a.id,
            content_type: "text".into(),
            text_value: Some(text.into()),
            file_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        };
        let moved = writer.create_content(input("move")).unwrap();
        let deleted = writer.create_content(input("delete")).unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let read_barrier = barrier.clone();
        let read = std::thread::spawn(move || {
            AFTER_EXPORT_LIBRARIES.with(|hook| {
                *hook.borrow_mut() = Some(Box::new(move || {
                    read_barrier.wait();
                    read_barrier.wait();
                }))
            });
            reader.custom_export_snapshot().unwrap()
        });
        barrier.wait();
        writer
            .conn
            .execute(
                "UPDATE contents SET library_id = ?1 WHERE id = ?2",
                params![b.id, moved.id],
            )
            .unwrap();
        writer
            .conn
            .execute("DELETE FROM contents WHERE id = ?1", [deleted.id])
            .unwrap();
        writer
            .conn
            .execute(
                "UPDATE libraries SET name = 'renamed' WHERE id = ?1",
                [a.id],
            )
            .unwrap();
        barrier.wait();
        let snapshot = read.join().unwrap();
        let exported_a = snapshot.iter().find(|(l, _)| l.id == a.id).unwrap();
        assert_eq!(exported_a.0.name, "A");
        assert_eq!(exported_a.1.len(), 2);
        assert_eq!(
            snapshot
                .iter()
                .flat_map(|(_, c)| c)
                .filter(|c| c.id == moved.id)
                .count(),
            1
        );
        assert!(snapshot
            .iter()
            .find(|(l, _)| l.id == b.id)
            .unwrap()
            .1
            .is_empty());
        let next = writer.custom_export_snapshot().unwrap();
        assert_eq!(next.iter().flat_map(|(_, c)| c).count(), 1);
        assert!(next.iter().any(|(l, _)| l.name == "renamed"));
    }
}
