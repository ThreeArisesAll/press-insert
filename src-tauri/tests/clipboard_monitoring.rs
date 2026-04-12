#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::{params, Connection, Result as SqliteResult};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::time::{SystemTime, UNIX_EPOCH};

const CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";
const CLIPBOARD_LIBRARY_TYPE: &str = "clipboard";
const MAX_CLIPBOARD_ITEMS: usize = 1000;

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

fn create_test_database() -> SqliteResult<Connection> {
    let conn = Connection::open_in_memory()?;
    conn.execute("PRAGMA foreign_keys = ON", [])?;

    conn.execute(
        "CREATE TABLE libraries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            library_type TEXT NOT NULL,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )",
        [],
    )?;

    conn.execute(
        "CREATE TABLE contents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            display_id INTEGER NOT NULL,
            library_id INTEGER NOT NULL,
            content_type TEXT NOT NULL,
            text_value TEXT,
            image_path TEXT,
            is_starred INTEGER NOT NULL DEFAULT 0,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
        )",
        [],
    )?;

    conn.execute(
        "CREATE TABLE settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )",
        [],
    )?;

    Ok(conn)
}

fn get_or_create_clipboard_library(conn: &Connection) -> SqliteResult<i64> {
    let existing = conn.query_row(
        "SELECT id FROM libraries WHERE library_type = ?1 LIMIT 1",
        params![CLIPBOARD_LIBRARY_TYPE],
        |row| row.get::<_, i64>(0),
    );

    match existing {
        Ok(id) => Ok(id),
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            let now = now_ts();
            conn.execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES (?1, ?2, 0, ?3, ?4)",
                params![CLIPBOARD_LIBRARY_NAME, CLIPBOARD_LIBRARY_TYPE, now, now],
            )?;
            Ok(conn.last_insert_rowid())
        }
        Err(e) => Err(e),
    }
}

fn insert_clipboard_content(
    conn: &Connection,
    library_id: i64,
    text: &str,
    position: i64,
) -> SqliteResult<()> {
    let now = now_ts();
    conn.execute(
        "INSERT INTO contents (display_id, library_id, content_type, text_value, image_path, is_starred, position, created_at, updated_at)
         VALUES (?1, ?2, 'text', ?3, NULL, 0, ?4, ?5, ?6)",
        params![position + 1, library_id, text, position, now, now],
    )?;
    Ok(())
}

fn enforce_max_items(conn: &Connection, library_id: i64) -> SqliteResult<()> {
    let mut stmt = conn.prepare(
        "SELECT id FROM contents
         WHERE library_id = ?1
         ORDER BY position ASC, id ASC",
    )?;
    let ids = stmt
        .query_map(params![library_id], |row| row.get::<_, i64>(0))?
        .collect::<SqliteResult<Vec<i64>>>()?;

    if ids.len() <= MAX_CLIPBOARD_ITEMS {
        return Ok(());
    }

    let overflow = ids.len() - MAX_CLIPBOARD_ITEMS;
    for content_id in ids.into_iter().take(overflow) {
        conn.execute("DELETE FROM contents WHERE id = ?1", params![content_id])?;
    }

    Ok(())
}

#[test]
fn clipboard_constants_match_expected_values() {
    assert_eq!(CLIPBOARD_LIBRARY_NAME, "Clipboard History");
    assert_eq!(CLIPBOARD_LIBRARY_TYPE, "clipboard");
    assert_eq!(MAX_CLIPBOARD_ITEMS, 1000);
}

#[test]
fn get_or_create_clipboard_library_is_idempotent() {
    let conn = create_test_database().expect("Failed to create DB");

    let first_id =
        get_or_create_clipboard_library(&conn).expect("Failed to create clipboard library");
    let second_id =
        get_or_create_clipboard_library(&conn).expect("Failed to get clipboard library");

    assert_eq!(
        first_id, second_id,
        "Repeated calls should return same library"
    );

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM libraries WHERE library_type = ?1",
            params![CLIPBOARD_LIBRARY_TYPE],
            |row| row.get(0),
        )
        .expect("Failed to count clipboard libraries");
    assert_eq!(count, 1, "Only one clipboard library should exist");
}

#[test]
fn clipboard_text_hash_is_stable_for_deduplication() {
    let text1 = "Sample clipboard text";
    let text2 = "Sample clipboard text";
    let text3 = "Different clipboard text";

    let mut h1 = DefaultHasher::new();
    text1.hash(&mut h1);
    let hash1 = h1.finish();

    let mut h2 = DefaultHasher::new();
    text2.hash(&mut h2);
    let hash2 = h2.finish();

    let mut h3 = DefaultHasher::new();
    text3.hash(&mut h3);
    let hash3 = h3.finish();

    assert_eq!(hash1, hash2, "Same content should hash to same value");
    assert_ne!(
        hash1, hash3,
        "Different content should hash to different value"
    );
}

#[test]
fn enforce_max_items_trims_oldest_entries() {
    let conn = create_test_database().expect("Failed to create DB");
    let library_id =
        get_or_create_clipboard_library(&conn).expect("Failed to create clipboard library");

    for idx in 0..(MAX_CLIPBOARD_ITEMS + 5) {
        insert_clipboard_content(&conn, library_id, &format!("item-{idx}"), idx as i64)
            .expect("Failed to insert content");
    }

    enforce_max_items(&conn, library_id).expect("Failed to enforce max items");

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE library_id = ?1",
            params![library_id],
            |row| row.get(0),
        )
        .expect("Failed to count contents");
    assert_eq!(count as usize, MAX_CLIPBOARD_ITEMS);

    // Oldest 5 entries should be removed, first remaining should be item-5.
    let first_remaining: String = conn
        .query_row(
            "SELECT text_value FROM contents
             WHERE library_id = ?1
             ORDER BY position ASC, id ASC
             LIMIT 1",
            params![library_id],
            |row| row.get(0),
        )
        .expect("Failed to query first remaining content");

    assert_eq!(first_remaining, "item-5");
}
