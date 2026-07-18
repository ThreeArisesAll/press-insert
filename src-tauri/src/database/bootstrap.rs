use super::*;
use crate::error::PressInsertError;
use rusqlite::OptionalExtension;
use std::path::PathBuf;
use tauri::Runtime;

impl Database {
    fn get_db_path<R: Runtime>(app_handle: &AppHandle<R>) -> Result<PathBuf, PressInsertError> {
        let app_data_dir = crate::database::app_data_dir(app_handle)?;
        fs::create_dir_all(&app_data_dir)?;
        Ok(app_data_dir.join("pi.db"))
    }

    pub(super) fn configure_connection(conn: &Connection) -> SqliteResult<()> {
        conn.busy_timeout(SQLITE_BUSY_TIMEOUT)?;
        if let Err(error) = conn.execute_batch("PRAGMA foreign_keys = ON") {
            tracing::error!(error = %error, "Failed to enable foreign keys");
        }
        match conn.query_row("PRAGMA journal_mode = WAL", [], |row| {
            row.get::<_, String>(0)
        }) {
            Ok(mode) => {
                if !mode.eq_ignore_ascii_case("wal") {
                    tracing::warn!(journal_mode = %mode, "WAL mode not active");
                }
            }
            Err(error) => {
                tracing::error!(error = %error, "Failed to enable WAL mode");
            }
        }
        if let Err(error) = conn.execute("PRAGMA synchronous = NORMAL", []) {
            tracing::error!(error = %error, "Failed to set synchronous NORMAL");
        }
        Ok(())
    }

    /// Initialize runtime database connection.
    ///
    /// Opens a standard plaintext SQLite database and configures connection pragmas.
    pub fn init<R: Runtime>(app_handle: &AppHandle<R>) -> Result<Self, PressInsertError> {
        let db_path = Self::get_db_path(app_handle)?;
        let conn = Connection::open(&db_path)?;
        Self::configure_connection(&conn)?;
        Ok(Database { conn })
    }

    fn ensure_license_singleton(&self) -> SqliteResult<()> {
        self.conn
            .execute("INSERT OR IGNORE INTO license (id) VALUES (1)", [])?;
        Ok(())
    }

    fn ensure_schema_tables(&self) -> SqliteResult<()> {
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS libraries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                library_type TEXT NOT NULL,
                position INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )",
            [],
        )?;

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS contents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                rapid_id INTEGER NOT NULL,
                library_id INTEGER NOT NULL,
                content_type TEXT NOT NULL,
                text_value TEXT,
                file_path TEXT,
                note_text TEXT,
                tags TEXT NOT NULL DEFAULT '[]',
                content_fingerprint TEXT,
                is_starred BOOLEAN NOT NULL DEFAULT 0,
                position INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                url_value TEXT,
                thumbnail_path TEXT,
                thumbnail_fingerprint TEXT,
                rapid_alias TEXT,
                FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
            )",
            [],
        )?;

        // ponytail: idempotent ALTER for pre-existing DBs created before
        // thumbnail_fingerprint existed. SQLite errors on duplicate column;
        // that single case is the no-op success path.
        match self.conn.execute(
            "ALTER TABLE contents ADD COLUMN thumbnail_fingerprint TEXT",
            [],
        ) {
            Ok(_) => {}
            Err(ref e) if e.to_string().contains("duplicate column") => {}
            Err(e) => return Err(e),
        }

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            [],
        )?;

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS license (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                license_key TEXT,
                machine_code TEXT,
                instance_id TEXT,
                activated_at INTEGER,
                last_validated_at INTEGER,
                expires_at INTEGER,
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                last_failure_at INTEGER,
                deactivated_at INTEGER,
                deactivation_pending_sync INTEGER NOT NULL DEFAULT 0,
                deactivation_sync_attempts INTEGER NOT NULL DEFAULT 0,
                last_deactivation_sync_error TEXT,
                is_active BOOLEAN NOT NULL DEFAULT 0
            )",
            [],
        )?;

        Ok(())
    }

    pub(super) fn create_tables(&self) -> Result<(), PressInsertError> {
        self.ensure_schema_tables()?;
        self.ensure_license_singleton()?;
        self.ensure_default_clipboard_library()?;
        self.create_content_indexes()?;
        Ok(())
    }

    pub(super) fn ensure_default_clipboard_library(&self) -> SqliteResult<()> {
        let existing_clipboard_id = self
            .conn
            .query_row(
                "SELECT id
                 FROM libraries
                 WHERE library_type = ?1
                 ORDER BY position ASC, id ASC
                 LIMIT 1",
                params![LibraryType::Clipboard],
                |row| row.get::<_, i64>(0),
            )
            .optional()?;

        if existing_clipboard_id.is_some() {
            return Ok(());
        }

        let now = chrono::Utc::now().timestamp();
        let tx = self.conn.unchecked_transaction()?;

        tx.execute(
            "UPDATE libraries SET position = position + 1, updated_at = ?1",
            params![now],
        )?;

        tx.execute(
            "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
             VALUES (?1, ?2, 0, ?3, ?4)",
            params![
                DEFAULT_CLIPBOARD_LIBRARY_NAME,
                LibraryType::Clipboard,
                now,
                now
            ],
        )?;

        tx.commit()?;
        Ok(())
    }

    #[cfg(debug_assertions)]
    pub fn reset_database(&self) -> SqliteResult<()> {
        let tx = self.conn.unchecked_transaction()?;

        tx.execute("DELETE FROM contents", [])?;
        tx.execute("DELETE FROM libraries", [])?;
        tx.execute("DELETE FROM settings", [])?;
        tx.execute("DELETE FROM license", [])?;
        tx.execute("INSERT OR IGNORE INTO license (id) VALUES (1)", [])?;

        tx.commit()?;
        self.ensure_default_clipboard_library()?;

        Ok(())
    }
}

pub async fn reset_database(_app_handle: AppHandle) -> Result<(), PressInsertError> {
    #[cfg(debug_assertions)]
    {
        crate::database::with_database(&_app_handle, |db| Ok(db.reset_database()?))
    }

    #[cfg(not(debug_assertions))]
    {
        Err(PressInsertError::PermissionDenied(
            "Database reset is only available in development builds".to_string(),
        ))
    }
}
