#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::{params, Connection, Result as SqliteResult};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone)]
struct Content {
    id: i64,
    display_id: i64,
    library_id: i64,
    text_value: Option<String>,
    image_path: Option<String>,
    is_starred: bool,
    position: i64,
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
        "CREATE UNIQUE INDEX idx_contents_display_id
         ON contents(display_id)",
        [],
    )?;

    Ok(conn)
}

fn insert_library(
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

fn map_content_row(row: &rusqlite::Row<'_>) -> SqliteResult<Content> {
    Ok(Content {
        id: row.get(0)?,
        display_id: row.get(1)?,
        library_id: row.get(2)?,
        text_value: row.get(3)?,
        image_path: row.get(4)?,
        is_starred: row.get::<_, i32>(5)? == 1,
        position: row.get(6)?,
    })
}

fn create_content(
    conn: &Connection,
    library_id: i64,
    content_type: &str,
    text_value: Option<&str>,
    image_path: Option<&str>,
) -> SqliteResult<Content> {
    let now = now_ts();
    let next_position: i64 = conn.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM contents WHERE library_id = ?1",
        params![library_id],
        |row| row.get(0),
    )?;

    let next_display_id: i64 = conn.query_row(
        "SELECT COALESCE(MAX(display_id), 0) + 1 FROM contents",
        [],
        |row| row.get(0),
    )?;

    conn.execute(
        "INSERT INTO contents (display_id, library_id, content_type, text_value, image_path, is_starred, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8)",
        params![
            next_display_id,
            library_id,
            content_type,
            text_value,
            image_path,
            next_position,
            now,
            now
        ],
    )?;

    get_content(conn, conn.last_insert_rowid())
}

fn get_content(conn: &Connection, id: i64) -> SqliteResult<Content> {
    conn.query_row(
        "SELECT id, display_id, library_id, text_value, image_path, is_starred, position
         FROM contents WHERE id = ?1",
        params![id],
        map_content_row,
    )
}

fn get_contents(conn: &Connection, library_id: i64) -> SqliteResult<Vec<Content>> {
    let mut stmt = conn.prepare(
        "SELECT id, display_id, library_id, text_value, image_path, is_starred, position
         FROM contents
         WHERE library_id = ?1
         ORDER BY position ASC, id ASC",
    )?;

    let rows = stmt
        .query_map(params![library_id], map_content_row)?
        .collect::<SqliteResult<Vec<Content>>>()?;
    Ok(rows)
}

fn update_content(
    conn: &Connection,
    id: i64,
    text_value: Option<&str>,
    image_path: Option<&str>,
) -> SqliteResult<Content> {
    let now = now_ts();
    conn.execute(
        "UPDATE contents SET text_value = ?1, image_path = ?2, updated_at = ?3 WHERE id = ?4",
        params![text_value, image_path, now, id],
    )?;
    get_content(conn, id)
}

fn update_content_starred(conn: &Connection, id: i64, is_starred: bool) -> SqliteResult<Content> {
    let now = now_ts();
    conn.execute(
        "UPDATE contents SET is_starred = ?1, updated_at = ?2 WHERE id = ?3",
        params![if is_starred { 1 } else { 0 }, now, id],
    )?;
    get_content(conn, id)
}

fn update_content_position(conn: &Connection, id: i64, position: i64) -> SqliteResult<()> {
    let now = now_ts();
    conn.execute(
        "UPDATE contents SET position = ?1, updated_at = ?2 WHERE id = ?3",
        params![position, now, id],
    )?;
    Ok(())
}

fn delete_content(conn: &Connection, id: i64) -> SqliteResult<()> {
    conn.execute("DELETE FROM contents WHERE id = ?1", params![id])?;
    Ok(())
}

fn count_contents(conn: &Connection, library_id: i64) -> SqliteResult<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM contents WHERE library_id = ?1",
        params![library_id],
        |row| row.get(0),
    )
}

#[test]
fn create_content_assigns_incremental_display_id_and_position() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = insert_library(&conn, "Main", "custom", 0).expect("Failed to create library");

    let first =
        create_content(&conn, lib_id, "text", Some("A"), None).expect("Failed to create first");
    let second =
        create_content(&conn, lib_id, "text", Some("B"), None).expect("Failed to create second");

    assert_eq!(first.display_id, 1);
    assert_eq!(first.position, 0);
    assert!(!first.is_starred);

    assert_eq!(second.display_id, 2);
    assert_eq!(second.position, 1);
    assert!(!second.is_starred);
}

#[test]
fn create_content_uses_global_display_id_sequence_across_libraries() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_a = insert_library(&conn, "A", "custom", 0).expect("Failed to create A");
    let lib_b = insert_library(&conn, "B", "custom", 1).expect("Failed to create B");

    let a1 = create_content(&conn, lib_a, "text", Some("A1"), None).expect("Failed to create A1");
    let a2 = create_content(&conn, lib_a, "text", Some("A2"), None).expect("Failed to create A2");
    let b1 = create_content(&conn, lib_b, "text", Some("B1"), None).expect("Failed to create B1");

    assert_eq!(a1.display_id, 1);
    assert_eq!(a2.display_id, 2);
    assert_eq!(
        b1.display_id, 3,
        "display_id should be globally incremental across libraries"
    );
}

#[test]
fn get_contents_orders_by_position_then_id() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = insert_library(&conn, "Main", "custom", 0).expect("Failed to create library");

    let c1 =
        create_content(&conn, lib_id, "text", Some("First"), None).expect("Failed to create c1");
    let c2 =
        create_content(&conn, lib_id, "text", Some("Second"), None).expect("Failed to create c2");
    let c3 =
        create_content(&conn, lib_id, "text", Some("Third"), None).expect("Failed to create c3");

    update_content_position(&conn, c1.id, 2).expect("Failed to move c1");
    update_content_position(&conn, c2.id, 0).expect("Failed to move c2");
    update_content_position(&conn, c3.id, 1).expect("Failed to move c3");

    let ordered = get_contents(&conn, lib_id).expect("Failed to load contents");
    let ids: Vec<i64> = ordered.iter().map(|c| c.id).collect();

    assert_eq!(ids, vec![c2.id, c3.id, c1.id]);
}

#[test]
fn update_content_text_and_image_keeps_identity_fields() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = insert_library(&conn, "Main", "custom", 0).expect("Failed to create library");
    let original =
        create_content(&conn, lib_id, "text", Some("Old"), None).expect("Failed to create content");

    let updated = update_content(&conn, original.id, Some("New"), Some("C:/tmp/example.png"))
        .expect("Failed to update");

    assert_eq!(updated.id, original.id);
    assert_eq!(updated.display_id, original.display_id);
    assert_eq!(updated.library_id, original.library_id);
    assert_eq!(updated.position, original.position);
    assert_eq!(updated.text_value.as_deref(), Some("New"));
    assert_eq!(updated.image_path.as_deref(), Some("C:/tmp/example.png"));
}

#[test]
fn update_content_starred_only_toggles_star_state() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = insert_library(&conn, "Main", "custom", 0).expect("Failed to create library");
    let original =
        create_content(&conn, lib_id, "text", Some("A"), None).expect("Failed to create content");

    let starred = update_content_starred(&conn, original.id, true).expect("Failed to star");
    let unstarred = update_content_starred(&conn, original.id, false).expect("Failed to unstar");

    assert!(starred.is_starred);
    assert_eq!(starred.display_id, original.display_id);
    assert_eq!(starred.position, original.position);

    assert!(!unstarred.is_starred);
    assert_eq!(unstarred.display_id, original.display_id);
    assert_eq!(unstarred.position, original.position);
}

#[test]
fn delete_content_removes_only_target_row() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = insert_library(&conn, "Main", "custom", 0).expect("Failed to create library");

    let c1 =
        create_content(&conn, lib_id, "text", Some("Keep"), None).expect("Failed to create c1");
    let c2 =
        create_content(&conn, lib_id, "text", Some("Delete"), None).expect("Failed to create c2");

    delete_content(&conn, c2.id).expect("Failed to delete c2");

    let remaining = get_contents(&conn, lib_id).expect("Failed to query remaining");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, c1.id);
}

#[test]
fn deleting_library_cascades_contents_when_foreign_keys_enabled() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = insert_library(&conn, "Main", "custom", 0).expect("Failed to create library");

    create_content(&conn, lib_id, "text", Some("A"), None).expect("Failed to create A");
    create_content(&conn, lib_id, "text", Some("B"), None).expect("Failed to create B");
    assert_eq!(count_contents(&conn, lib_id).unwrap(), 2);

    conn.execute("DELETE FROM libraries WHERE id = ?1", params![lib_id])
        .expect("Failed to delete library");

    assert_eq!(
        count_contents(&conn, lib_id).unwrap(),
        0,
        "Deleting library should cascade to its contents"
    );
}
