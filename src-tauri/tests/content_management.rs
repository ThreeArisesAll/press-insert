#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::{params, Connection, Result as SqliteResult};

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
            rapid_id INTEGER NOT NULL,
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

fn create_library(conn: &Connection, name: &str, library_type: &str) -> SqliteResult<i64> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    conn.execute(
        "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
         VALUES (?1, ?2, 0, ?3, ?4)",
        params![name, library_type, now, now],
    )?;
    Ok(conn.last_insert_rowid())
}

fn create_content(
    conn: &Connection,
    library_id: i64,
    rapid_id: i64,
    content_type: &str,
    text_value: &str,
    is_starred: bool,
    position: i64,
) -> SqliteResult<i64> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    conn.execute(
        "INSERT INTO contents (rapid_id, library_id, content_type, text_value, is_starred, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![rapid_id, library_id, content_type, text_value, is_starred as i32, position, now, now],
    )?;
    Ok(conn.last_insert_rowid())
}

#[test]
fn content_creation_with_rapid_id() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = create_library(&conn, "Test Library", "user").expect("Failed to create library");

    create_content(&conn, lib_id, 1, "text", "First content", false, 0)
        .expect("Failed to create content 1");
    create_content(&conn, lib_id, 2, "text", "Second content", false, 1)
        .expect("Failed to create content 2");

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE library_id = ?1",
            params![lib_id],
            |row| row.get(0),
        )
        .expect("Failed to count contents");

    assert_eq!(count, 2);
}

#[test]
fn content_starred_partitioning() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id =
        create_library(&conn, "Starred Library", "user").expect("Failed to create library");

    create_content(&conn, lib_id, 1, "text", "Starred 1", true, 0)
        .expect("Failed to create starred 1");
    create_content(&conn, lib_id, 2, "text", "Unstarred 1", false, 1)
        .expect("Failed to create unstarred 1");
    create_content(&conn, lib_id, 3, "text", "Starred 2", true, 2)
        .expect("Failed to create starred 2");

    let starred_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE library_id = ?1 AND is_starred = 1",
            params![lib_id],
            |row| row.get(0),
        )
        .expect("Failed to count starred");

    let unstarred_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE library_id = ?1 AND is_starred = 0",
            params![lib_id],
            |row| row.get(0),
        )
        .expect("Failed to count unstarred");

    assert_eq!(starred_count, 2);
    assert_eq!(unstarred_count, 1);
}

#[test]
fn content_position_ordering() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = create_library(&conn, "Position Test", "user").expect("Failed to create library");

    create_content(&conn, lib_id, 3, "text", "Third", false, 2).expect("Failed to create third");
    create_content(&conn, lib_id, 1, "text", "First", false, 0).expect("Failed to create first");
    create_content(&conn, lib_id, 2, "text", "Second", false, 1).expect("Failed to create second");

    let mut stmt = conn
        .prepare("SELECT rapid_id FROM contents WHERE library_id = ?1 ORDER BY position ASC")
        .expect("Failed to prepare statement");

    let ids: Vec<i64> = stmt
        .query_map(params![lib_id], |row| row.get::<_, i64>(0))
        .expect("Failed to query")
        .collect::<SqliteResult<Vec<i64>>>()
        .expect("Failed to collect");

    assert_eq!(ids, vec![1, 2, 3]);
}

#[test]
fn content_delete_cascade() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib_id = create_library(&conn, "Delete Cascade", "user").expect("Failed to create library");

    let content_id = create_content(&conn, lib_id, 1, "text", "To be deleted", false, 0)
        .expect("Failed to create content");

    conn.execute("DELETE FROM libraries WHERE id = ?1", params![lib_id])
        .expect("Failed to delete library");

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE id = ?1",
            params![content_id],
            |row| row.get(0),
        )
        .expect("Failed to count");

    assert_eq!(
        count, 0,
        "Content should be deleted when library is deleted"
    );
}

#[test]
fn multiple_libraries_isolation() {
    let conn = create_test_database().expect("Failed to create DB");
    let lib1 = create_library(&conn, "Library 1", "user").expect("Failed to create lib1");
    let lib2 = create_library(&conn, "Library 2", "user").expect("Failed to create lib2");

    create_content(&conn, lib1, 1, "text", "Lib1 Content", false, 0)
        .expect("Failed to create lib1 content");
    create_content(&conn, lib2, 1, "text", "Lib2 Content", false, 0)
        .expect("Failed to create lib2 content");

    let lib1_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE library_id = ?1",
            params![lib1],
            |row| row.get(0),
        )
        .expect("Failed to count lib1");

    let lib2_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM contents WHERE library_id = ?1",
            params![lib2],
            |row| row.get(0),
        )
        .expect("Failed to count lib2");

    assert_eq!(lib1_count, 1);
    assert_eq!(lib2_count, 1);
}
