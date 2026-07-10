use super::*;
use crate::error::PressInsertError;
use rusqlite::OptionalExtension;
use std::path::PathBuf;
use tauri::Runtime;

impl Database {
    fn get_db_path<R: Runtime>(app_handle: &AppHandle<R>) -> Result<PathBuf, PressInsertError> {
        let app_data_dir = crate::database::app_data_dir(app_handle)?;
        fs::create_dir_all(&app_data_dir)?;
        Ok(app_data_dir.join("press_insert.db"))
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
                rapid_alias TEXT,
                FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
            )",
            [],
        )?;

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )",
            [],
        )?;

        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_meta (
                key TEXT PRIMARY KEY,
                value INTEGER NOT NULL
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

    pub(super) fn get_schema_version(&self) -> SqliteResult<i64> {
        let version = self
            .conn
            .query_row(
                "SELECT value FROM schema_meta WHERE key = ?1",
                params![SCHEMA_META_KEY_VERSION],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);
        Ok(version)
    }

    pub(super) fn set_schema_version(&self, version: i64) -> SqliteResult<()> {
        self.conn.execute(
            "INSERT INTO schema_meta (key, value)
             VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![SCHEMA_META_KEY_VERSION, version],
        )?;
        Ok(())
    }

    pub(super) fn run_migrations(&self) -> Result<(), PressInsertError> {
        let mut schema_version = self.get_schema_version()?;

        self.migrate_step(1, &mut schema_version, |db| {
            db.migrate_license_table()?;
            db.migrate_contents_rapid_id_column()?;
            db.normalize_content_rapid_ids()
        })?;
        self.migrate_step(2, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "content_fingerprint",
                "ALTER TABLE contents ADD COLUMN content_fingerprint TEXT",
            )
        })?;
        self.migrate_step(3, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "note_text",
                "ALTER TABLE contents ADD COLUMN note_text TEXT",
            )
        })?;
        self.migrate_step(4, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "video_path",
                "ALTER TABLE contents ADD COLUMN video_path TEXT",
            )
        })?;
        self.migrate_step(5, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "audio_path",
                "ALTER TABLE contents ADD COLUMN audio_path TEXT",
            )
        })?;
        self.migrate_step(6, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "tags",
                "ALTER TABLE contents ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'",
            )?;
            db.conn
                .execute("UPDATE contents SET content_fingerprint = NULL", [])?;
            Ok(())
        })?;
        self.migrate_step(7, &mut schema_version, |db| {
            db.normalize_content_rapid_ids()
        })?;
        self.migrate_step(8, &mut schema_version, |db| {
            db.migrate_contents_rapid_id_column()?;
            db.normalize_content_rapid_ids()
        })?;
        self.migrate_step(9, &mut schema_version, |db| {
            db.normalize_content_rapid_ids()
        })?;
        self.migrate_step(10, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "url_value",
                "ALTER TABLE contents ADD COLUMN url_value TEXT",
            )?;
            db.ensure_column(
                "contents",
                "thumbnail_path",
                "ALTER TABLE contents ADD COLUMN thumbnail_path TEXT",
            )
        })?;
        self.migrate_step(11, &mut schema_version, |db| {
            db.migrate_contents_unify_file_path()
        })?;
        self.migrate_step(12, &mut schema_version, |db| {
            db.ensure_column(
                "contents",
                "rapid_alias",
                "ALTER TABLE contents ADD COLUMN rapid_alias TEXT",
            )
        })?;

        self.create_content_indexes()?;

        if schema_version > CURRENT_SCHEMA_VERSION {
            tracing::warn!(
                db_version = schema_version,
                supported_version = CURRENT_SCHEMA_VERSION,
                "Database schema version is newer than supported"
            );
        }

        Ok(())
    }

    fn migrate_step(
        &self,
        version: i64,
        schema_version: &mut i64,
        step: impl FnOnce(&Self) -> SqliteResult<()>,
    ) -> Result<(), PressInsertError> {
        if *schema_version < version {
            step(self)?;
            self.set_schema_version(version)?;
            *schema_version = version;
        }
        Ok(())
    }

    fn has_column(&self, table: &str, column: &str) -> bool {
        self.conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info(?1) WHERE name = ?2",
                params![table, column],
                |row| row.get::<_, i64>(0),
            )
            .unwrap_or(0)
            > 0
    }

    fn ensure_column(&self, table: &str, column: &str, alter_sql: &str) -> SqliteResult<()> {
        if !self.has_column(table, column) {
            self.conn.execute(alter_sql, [])?;
        }
        Ok(())
    }

    fn migrate_license_table(&self) -> SqliteResult<()> {
        self.ensure_column(
            "license",
            "instance_id",
            "ALTER TABLE license ADD COLUMN instance_id TEXT",
        )?;
        self.ensure_column(
            "license",
            "deactivated_at",
            "ALTER TABLE license ADD COLUMN deactivated_at INTEGER",
        )?;
        self.ensure_column(
            "license",
            "expires_at",
            "ALTER TABLE license ADD COLUMN expires_at INTEGER",
        )?;
        self.ensure_column(
            "license",
            "consecutive_failures",
            "ALTER TABLE license ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0",
        )?;
        self.ensure_column(
            "license",
            "last_failure_at",
            "ALTER TABLE license ADD COLUMN last_failure_at INTEGER",
        )?;
        self.ensure_column(
            "license",
            "deactivation_pending_sync",
            "ALTER TABLE license ADD COLUMN deactivation_pending_sync INTEGER NOT NULL DEFAULT 0",
        )?;
        self.ensure_column(
            "license",
            "deactivation_sync_attempts",
            "ALTER TABLE license ADD COLUMN deactivation_sync_attempts INTEGER NOT NULL DEFAULT 0",
        )?;
        self.ensure_column(
            "license",
            "last_deactivation_sync_error",
            "ALTER TABLE license ADD COLUMN last_deactivation_sync_error TEXT",
        )?;
        Ok(())
    }

    fn migrate_contents_rapid_id_column(&self) -> SqliteResult<()> {
        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_display_id", [])?;
        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_library_display_id", [])?;

        if !self.has_column("contents", "rapid_id") {
            if self.has_column("contents", "display_id") {
                self.conn.execute(
                    "ALTER TABLE contents RENAME COLUMN display_id TO rapid_id",
                    [],
                )?;
            } else {
                self.conn
                    .execute("ALTER TABLE contents ADD COLUMN rapid_id INTEGER", [])?;
            }
        }

        Ok(())
    }

    /// Migration v11: Unify image_path/video_path/audio_path into a single file_path column.
    ///
    /// Creates a new contents table with the updated schema, migrates data by merging
    /// the three path columns via COALESCE, and updates legacy content_type values
    /// (image/video/audio/pdf) to 'file'.
    fn migrate_contents_unify_file_path(&self) -> SqliteResult<()> {
        let has_image_path = self.has_column("contents", "image_path");
        let has_file_path = self.has_column("contents", "file_path");

        if !has_image_path {
            if has_file_path {
                self.conn.execute(
                    "UPDATE contents SET content_type = 'file'
                     WHERE content_type IN ('image', 'video', 'audio', 'pdf')",
                    [],
                )?;
            }
            return Ok(());
        }

        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS contents_new (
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
                FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
            )",
        )?;

        self.conn.execute_batch(
            "INSERT INTO contents_new (
                id, rapid_id, library_id, content_type, text_value, file_path,
                note_text, tags, content_fingerprint, is_starred, position,
                created_at, updated_at, url_value, thumbnail_path
            )
            SELECT
                id, rapid_id, library_id,
                CASE
                    WHEN content_type IN ('image', 'video', 'audio', 'pdf') THEN 'file'
                    ELSE content_type
                END,
                text_value,
                COALESCE(image_path, video_path, audio_path),
                note_text, tags, content_fingerprint, is_starred, position,
                created_at, updated_at, url_value, thumbnail_path
            FROM contents",
        )?;

        self.conn.execute_batch("DROP TABLE contents")?;
        self.conn
            .execute_batch("ALTER TABLE contents_new RENAME TO contents")?;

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
