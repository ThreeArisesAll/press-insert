#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::{params, Connection, Result as SqliteResult};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LIBRARY_ITEMS: usize = 1000;

#[derive(Debug, Clone)]
struct Content {
    id: i64,
    display_id: i64,
    library_id: i64,
    content_type: String,
    text_value: Option<String>,
    image_path: Option<String>,
    is_starred: bool,
    position: i64,
    created_at: i64,
}

#[derive(Debug)]
struct MoveContentInput {
    content_id: i64,
    new_library_id: i64,
}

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
            library_type TEXT NOT NULL DEFAULT 'custom',
            position INTEGER NOT NULL DEFAULT 0,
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
            content_type TEXT NOT NULL DEFAULT 'text',
            text_value TEXT,
            image_path TEXT,
            is_starred INTEGER NOT NULL DEFAULT 0,
            position INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
        )",
        [],
    )?;

    conn.execute(
        "CREATE UNIQUE INDEX idx_contents_display_id
         ON contents(display_id)",
        [],
    )?;

    Ok(conn)
}

fn insert_test_library(
    conn: &Connection,
    name: &str,
    library_type: &str,
    position: i64,
) -> SqliteResult<i64> {
    let now = now_ts();
    conn.execute(
        "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![name, library_type, position, now, now],
    )?;
    Ok(conn.last_insert_rowid())
}

fn next_display_id(conn: &Connection) -> SqliteResult<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(display_id), 0) + 1 FROM contents",
        [],
        |row| row.get(0),
    )
}

fn insert_test_content(
    conn: &Connection,
    library_id: i64,
    text_value: &str,
    is_starred: bool,
    position: i64,
    display_id: Option<i64>,
) -> SqliteResult<i64> {
    let now = now_ts();
    let resolved_display_id = match display_id {
        Some(value) => value,
        None => next_display_id(conn)?,
    };

    conn.execute(
        "INSERT INTO contents (display_id, library_id, content_type, text_value, is_starred, position, created_at, updated_at)
         VALUES (?1, ?2, 'text', ?3, ?4, ?5, ?6, ?7)",
        params![
            resolved_display_id,
            library_id,
            text_value,
            if is_starred { 1 } else { 0 },
            position,
            now,
            now
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

fn map_content_row(row: &rusqlite::Row<'_>) -> SqliteResult<Content> {
    Ok(Content {
        id: row.get(0)?,
        display_id: row.get(1)?,
        library_id: row.get(2)?,
        content_type: row.get(3)?,
        text_value: row.get(4)?,
        image_path: row.get(5)?,
        is_starred: row.get::<_, i32>(6)? == 1,
        position: row.get(7)?,
        created_at: row.get(8)?,
    })
}

fn get_content(conn: &Connection, content_id: i64) -> SqliteResult<Content> {
    conn.query_row(
        "SELECT id, display_id, library_id, content_type, text_value, image_path, is_starred, position, created_at
         FROM contents WHERE id = ?1",
        params![content_id],
        map_content_row,
    )
}

fn get_library_contents(conn: &Connection, library_id: i64) -> SqliteResult<Vec<Content>> {
    let mut stmt = conn.prepare(
        "SELECT id, display_id, library_id, content_type, text_value, image_path, is_starred, position, created_at
         FROM contents
         WHERE library_id = ?1
         ORDER BY position ASC, id ASC",
    )?;

    let rows = stmt
        .query_map(params![library_id], map_content_row)?
        .collect::<SqliteResult<Vec<Content>>>()?;

    Ok(rows)
}

fn count_contents_in_library(conn: &Connection, library_id: i64) -> SqliteResult<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM contents WHERE library_id = ?1",
        params![library_id],
        |row| row.get(0),
    )
}

fn library_item_limit(conn: &Connection, library_id: i64) -> SqliteResult<Option<usize>> {
    conn.query_row(
        "SELECT library_type FROM libraries WHERE id = ?1",
        params![library_id],
        |row| row.get::<_, String>(0),
    )
    .map(|library_type| match library_type.as_str() {
        "clipboard" | "custom" => Some(MAX_LIBRARY_ITEMS),
        _ => None,
    })
}

fn get_oldest_content_ids(
    conn: &Connection,
    library_id: i64,
    count_to_delete: usize,
) -> SqliteResult<Vec<i64>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM contents
         WHERE library_id = ?1
         ORDER BY created_at ASC, id ASC
         LIMIT ?2",
    )?;

    let ids = stmt.query_map(params![library_id, count_to_delete as i64], |row| {
        row.get(0)
    })?;

    ids.collect()
}

fn enforce_clipboard_max_items(conn: &Connection, library_id: i64) -> SqliteResult<()> {
    let Some(limit) = library_item_limit(conn, library_id)? else {
        return Ok(());
    };

    let count = count_contents_in_library(conn, library_id)? as usize;
    if count <= limit {
        return Ok(());
    }

    let overflow = count - limit;
    let oldest_ids = get_oldest_content_ids(conn, library_id, overflow)?;
    for content_id in oldest_ids {
        conn.execute("DELETE FROM contents WHERE id = ?1", params![content_id])?;
    }

    Ok(())
}

fn move_content_to_library(
    conn: &mut Connection,
    input: MoveContentInput,
) -> SqliteResult<Content> {
    let now = now_ts();
    let original = get_content(conn, input.content_id)?;

    if original.library_id == input.new_library_id {
        return Ok(original);
    }

    let original_position = original.position;
    let original_library_id = original.library_id;
    let tx = conn.unchecked_transaction()?;

    let insertion_position: i64 = if original.is_starred {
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

    tx.execute(
        "INSERT INTO contents (display_id, library_id, content_type, text_value, image_path, is_starred, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            original.display_id,
            input.new_library_id,
            original.content_type,
            original.text_value,
            original.image_path,
            if original.is_starred { 1 } else { 0 },
            insertion_position,
            now,
            now
        ],
    )?;

    let moved_id = tx.last_insert_rowid();
    tx.commit()?;

    enforce_clipboard_max_items(conn, input.new_library_id)?;

    get_content(conn, moved_id)
}

#[test]
fn move_to_empty_library_keeps_original_display_id() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let src = insert_test_library(&conn, "Source", "custom", 0).expect("Failed to create source");
    let dst = insert_test_library(&conn, "Destination", "custom", 1)
        .expect("Failed to create destination");
    let original_id = insert_test_content(&conn, src, "Move me", false, 0, Some(5))
        .expect("Failed to create source content");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: original_id,
            new_library_id: dst,
        },
    )
    .expect("Move failed");

    assert_ne!(
        moved.id, original_id,
        "Cross-library move should create a new row"
    );
    assert_eq!(
        moved.display_id, 5,
        "Cross-library move should preserve display_id"
    );
    assert_eq!(moved.library_id, dst);
    assert_eq!(moved.position, 0);
    assert_eq!(count_contents_in_library(&conn, src).unwrap(), 0);
    assert_eq!(count_contents_in_library(&conn, dst).unwrap(), 1);
}

#[test]
fn move_non_starred_to_top_of_normal_section() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let src = insert_test_library(&conn, "Source", "custom", 0).expect("Failed to create source");
    let dst = insert_test_library(&conn, "Destination", "custom", 1)
        .expect("Failed to create destination");

    let original_id = insert_test_content(&conn, src, "normal-source", false, 0, Some(10))
        .expect("Failed to create source content");

    insert_test_content(&conn, dst, "starred", true, 0, Some(1)).expect("Failed to seed starred");
    insert_test_content(&conn, dst, "normal-a", false, 1, Some(2))
        .expect("Failed to seed normal-a");
    insert_test_content(&conn, dst, "normal-b", false, 2, Some(3))
        .expect("Failed to seed normal-b");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: original_id,
            new_library_id: dst,
        },
    )
    .expect("Move failed");

    assert_eq!(
        moved.display_id, 10,
        "display_id should be preserved after move"
    );
    assert_eq!(
        moved.position, 1,
        "Moved normal content should be inserted at top of normal section"
    );

    let contents = get_library_contents(&conn, dst).expect("Failed to query destination contents");
    let positions: Vec<(String, i64)> = contents
        .iter()
        .map(|c| (c.text_value.clone().unwrap_or_default(), c.position))
        .collect();

    assert_eq!(
        positions,
        vec![
            ("starred".to_string(), 0),
            ("normal-source".to_string(), 1),
            ("normal-a".to_string(), 2),
            ("normal-b".to_string(), 3),
        ]
    );
}

#[test]
fn move_starred_content_stays_above_normal() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let src = insert_test_library(&conn, "Source", "custom", 0).expect("Failed to create source");
    let dst = insert_test_library(&conn, "Destination", "custom", 1)
        .expect("Failed to create destination");

    let original_id = insert_test_content(&conn, src, "starred-source", true, 0, Some(20))
        .expect("Failed to create source content");

    insert_test_content(&conn, dst, "starred-a", true, 0, Some(1))
        .expect("Failed to seed starred-a");
    insert_test_content(&conn, dst, "normal-a", false, 1, Some(2))
        .expect("Failed to seed normal-a");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: original_id,
            new_library_id: dst,
        },
    )
    .expect("Move failed");

    assert!(moved.is_starred);
    assert_eq!(
        moved.display_id, 20,
        "display_id should be preserved after move"
    );
    assert_eq!(
        moved.position, 0,
        "Moved starred content should be placed at top"
    );

    let contents = get_library_contents(&conn, dst).expect("Failed to query destination contents");
    let texts_in_order: Vec<String> = contents
        .iter()
        .map(|c| c.text_value.clone().unwrap_or_default())
        .collect();

    assert_eq!(
        texts_in_order,
        vec![
            "starred-source".to_string(),
            "starred-a".to_string(),
            "normal-a".to_string(),
        ]
    );
}

#[test]
fn move_within_same_library_is_noop() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let lib = insert_test_library(&conn, "Only", "custom", 0).expect("Failed to create library");
    let id = insert_test_content(&conn, lib, "same-lib", false, 0, Some(7))
        .expect("Failed to insert content");
    let before = get_content(&conn, id).expect("Failed to read content before move");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: id,
            new_library_id: lib,
        },
    )
    .expect("Move failed");

    assert_eq!(moved.id, before.id);
    assert_eq!(moved.display_id, before.display_id);
    assert_eq!(moved.position, before.position);
    assert_eq!(count_contents_in_library(&conn, lib).unwrap(), 1);
}

#[test]
fn move_reclaims_source_positions() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let src = insert_test_library(&conn, "Source", "custom", 0).expect("Failed to create source");
    let dst = insert_test_library(&conn, "Destination", "custom", 1)
        .expect("Failed to create destination");

    let moved_out = insert_test_content(&conn, src, "move-out", false, 0, Some(11))
        .expect("Failed to insert move-out");
    insert_test_content(&conn, src, "stay", false, 1, Some(12)).expect("Failed to insert stay");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: moved_out,
            new_library_id: dst,
        },
    )
    .expect("Move failed");

    assert_ne!(moved.id, moved_out);

    let src_contents = get_library_contents(&conn, src).expect("Failed to query source");
    assert_eq!(src_contents.len(), 1);
    assert_eq!(src_contents[0].text_value.as_deref(), Some("stay"));
    assert_eq!(
        src_contents[0].position, 0,
        "Source positions should be compact after move"
    );
}

#[test]
fn move_into_clipboard_history_refreshes_created_at_and_trims_to_capacity() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let src = insert_test_library(&conn, "Source", "custom", 0).expect("Failed to create source");
    let clipboard = insert_test_library(&conn, "Clipboard History", "clipboard", 1)
        .expect("Failed to create clipboard history");

    for idx in 0..MAX_LIBRARY_ITEMS {
        let id = insert_test_content(
            &conn,
            clipboard,
            &format!("clipboard-{idx}"),
            false,
            idx as i64,
            Some((idx + 1) as i64),
        )
        .expect("Failed to seed clipboard content");

        conn.execute(
            "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![1_000_i64 + idx as i64, id],
        )
        .expect("Failed to backdate clipboard content");
    }

    let source_content_id =
        insert_test_content(&conn, src, "moved-into-clipboard", false, 0, Some(5_000))
            .expect("Failed to insert source content");
    conn.execute(
        "UPDATE contents SET created_at = 10, updated_at = 10 WHERE id = ?1",
        params![source_content_id],
    )
    .expect("Failed to backdate source content");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: source_content_id,
            new_library_id: clipboard,
        },
    )
    .expect("Move failed");

    assert_eq!(
        count_contents_in_library(&conn, clipboard).unwrap() as usize,
        MAX_LIBRARY_ITEMS
    );
    assert_eq!(count_contents_in_library(&conn, src).unwrap(), 0);
    assert!(
        moved.created_at > 10,
        "Moved content should receive a fresh created_at timestamp"
    );

    let clipboard_contents =
        get_library_contents(&conn, clipboard).expect("Failed to query clipboard contents");
    assert!(
        clipboard_contents
            .iter()
            .any(|content| content.id == moved.id
                && content.text_value.as_deref() == Some("moved-into-clipboard")),
        "Moved content should still exist after capacity enforcement"
    );
    assert!(
        clipboard_contents
            .iter()
            .all(|content| content.text_value.as_deref() != Some("clipboard-0")),
        "Oldest clipboard item should be trimmed after overflow"
    );
}

#[test]
fn move_into_custom_library_refreshes_created_at_and_trims_to_capacity() {
    let mut conn = create_test_database().expect("Failed to create test DB");

    let src =
        insert_test_library(&conn, "Source", "clipboard", 0).expect("Failed to create source");
    let custom =
        insert_test_library(&conn, "Custom", "custom", 1).expect("Failed to create custom library");

    for idx in 0..MAX_LIBRARY_ITEMS {
        let id = insert_test_content(
            &conn,
            custom,
            &format!("custom-{idx}"),
            false,
            idx as i64,
            Some((idx + 1) as i64),
        )
        .expect("Failed to seed custom content");

        conn.execute(
            "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![2_000_i64 + idx as i64, id],
        )
        .expect("Failed to backdate custom content");
    }

    let source_content_id =
        insert_test_content(&conn, src, "moved-into-custom", false, 0, Some(6_000))
            .expect("Failed to insert source content");
    conn.execute(
        "UPDATE contents SET created_at = 10, updated_at = 10 WHERE id = ?1",
        params![source_content_id],
    )
    .expect("Failed to backdate source content");

    let moved = move_content_to_library(
        &mut conn,
        MoveContentInput {
            content_id: source_content_id,
            new_library_id: custom,
        },
    )
    .expect("Move failed");

    assert_eq!(
        count_contents_in_library(&conn, custom).unwrap() as usize,
        MAX_LIBRARY_ITEMS
    );
    assert_eq!(count_contents_in_library(&conn, src).unwrap(), 0);
    assert!(
        moved.created_at > 10,
        "Moved content should receive a fresh created_at timestamp"
    );

    let custom_contents =
        get_library_contents(&conn, custom).expect("Failed to query custom contents");
    assert!(
        custom_contents.iter().any(|content| content.id == moved.id
            && content.text_value.as_deref() == Some("moved-into-custom")),
        "Moved content should still exist after custom-library capacity enforcement"
    );
    assert!(
        custom_contents
            .iter()
            .all(|content| content.text_value.as_deref() != Some("custom-0")),
        "Oldest custom-library item should be trimmed after overflow"
    );
}
