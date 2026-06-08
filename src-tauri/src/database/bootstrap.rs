use super::*;
use crate::error::PressInsertError;
use crate::secure_storage::{KeyringSecretStore, SecretStore};
use rusqlite::OptionalExtension;
use std::fs;
use std::path::PathBuf;

const KEYRING_SERVICE: &str = "press-insert";
const KEYRING_ACCOUNT_DB_KEY: &str = "db-encryption-key";

impl Database {
    fn get_db_path(app_handle: &AppHandle) -> Result<PathBuf, PressInsertError> {
        let app_data_dir = app_handle
            .path()
            .app_data_dir()
            .map_err(|e| PressInsertError::Internal(format!("Failed to get app data directory: {}", e)))?;
        fs::create_dir_all(&app_data_dir)?;
        Ok(app_data_dir.join("press_insert.db"))
    }

    fn configure_connection(conn: &Connection) -> SqliteResult<()> {
        conn.busy_timeout(SQLITE_BUSY_TIMEOUT)?;
        if let Err(error) = conn.execute_batch("PRAGMA foreign_keys = ON") {
            eprintln!("[database] Failed to enable foreign keys: {}", error);
        }
        match conn.query_row("PRAGMA journal_mode = WAL", [], |row| {
            row.get::<_, String>(0)
        }) {
            Ok(mode) => {
                if !mode.eq_ignore_ascii_case("wal") {
                    eprintln!(
                        "[database] WAL mode not active, current journal_mode={}",
                        mode
                    );
                }
            }
            Err(error) => {
                eprintln!("[database] Failed to enable WAL mode: {}", error);
            }
        }
        if let Err(error) = conn.execute("PRAGMA synchronous = NORMAL", []) {
            eprintln!("[database] Failed to set synchronous NORMAL: {}", error);
        }
        Ok(())
    }

    /// Get or create the database encryption key from OS keyring.
    fn get_or_create_encryption_key() -> Result<String, String> {
        let store = KeyringSecretStore;
        match store
            .get_secret(KEYRING_SERVICE, KEYRING_ACCOUNT_DB_KEY)
            .map_err(|e| format!("Failed to read encryption key from keyring: {}", e))?
        {
            Some(key) => Ok(key),
            None => {
                let key = Self::generate_random_key();
                store
                    .set_secret(KEYRING_SERVICE, KEYRING_ACCOUNT_DB_KEY, &key)
                    .map_err(|e| format!("Failed to store encryption key in keyring: {}", e))?;
                Ok(key)
            }
        }
    }

    /// Generate a 32-byte random hex key for SQLCipher using the OS CSPRNG.
    fn generate_random_key() -> String {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).expect("failed to get random bytes from OS CSPRNG");
        bytes.iter().map(|b| format!("{:02x}", b)).collect()
    }

    /// Check if the database file at `db_path` is a plaintext (unencrypted) SQLite database.
    ///
    /// SQLCipher databases start with a different header than standard SQLite.
    /// A standard SQLite file begins with "SQLite format 3\000".
    fn is_plaintext_database(db_path: &Path) -> bool {
        let header = match fs::read(db_path) {
            Ok(data) if data.len() >= 16 => data[..16].to_vec(),
            _ => return false,
        };
        header.starts_with(b"SQLite format 3\0")
    }

    /// Encrypt an existing plaintext database using SQLCipher's `sqlcipher_export`.
    ///
    /// Strategy:
    /// 1. Copy the plaintext file to a `.bak` backup
    /// 2. Remove the original
    /// 3. Create a new encrypted database at the original path
    /// 4. Attach the plaintext backup and copy all data via `sqlcipher_export`
    fn encrypt_existing_database(db_path: &Path, key: &str) -> Result<(), PressInsertError> {
        let backup_path = db_path.with_extension("db.bak");

        // Backup the original file
        fs::copy(db_path, &backup_path)
            .map_err(|e| PressInsertError::Internal(format!("Failed to backup database: {}", e)))?;

        // Remove the original so we can replace it with an encrypted version
        fs::remove_file(db_path)
            .map_err(|e| PressInsertError::Internal(format!("Failed to remove original database: {}", e)))?;

        // Create a new encrypted database at the original path
        let conn = Connection::open(db_path)
            .map_err(|e| PressInsertError::Database(e))?;

        // Set the encryption key
        conn.execute_batch(&format!("PRAGMA key = '{}'", key.replace('\'', "''")))
            .map_err(|e| PressInsertError::Database(e))?;

        // Attach the plaintext backup as an external database (empty key = no encryption)
        let backup_path_str = backup_path.to_string_lossy().replace('\'', "''");
        conn.execute_batch(&format!(
            "ATTACH DATABASE '{}' AS plaintext KEY ''",
            backup_path_str
        ))
        .map_err(|e| PressInsertError::Database(e))?;

        // Export all data from the attached plaintext database to the encrypted main database.
        {
            let mut stmt = conn
                .prepare("SELECT sqlcipher_export('main', 'plaintext')")
                .map_err(|e| PressInsertError::Database(e))?;
            let _ = stmt
                .query_row([], |row| row.get::<_, String>(0))
                .map_err(|e| PressInsertError::Database(e))?;
        }

        // Detach the plaintext backup
        conn.execute_batch("DETACH DATABASE plaintext")
            .map_err(|e| PressInsertError::Database(e))?;

        drop(conn);

        // Remove the backup file
        let _ = fs::remove_file(&backup_path);

        Ok(())
    }

    /// Initialize runtime database connection with SQLCipher encryption.
    ///
    /// This method:
    /// 1. Gets or creates an encryption key from the OS keyring
    /// 2. Detects if the database is plaintext and encrypts it if needed
    /// 3. Opens the database with the encryption key
    /// 4. Configures connection pragmas
    pub fn init(app_handle: &AppHandle) -> Result<Self, PressInsertError> {
        let db_path = Self::get_db_path(app_handle)?;
        let key = Self::get_or_create_encryption_key()
            .map_err(|e| PressInsertError::Internal(e))?;

        // If the file exists and is plaintext, encrypt it first
        if db_path.exists() && Self::is_plaintext_database(&db_path) {
            Self::encrypt_existing_database(&db_path, &key)?;
        }

        let conn = Connection::open(&db_path)?;

        // Apply encryption key (must be first pragma after open)
        conn.execute_batch(&format!("PRAGMA key = '{}'", key.replace('\'', "''")))
            .map_err(|e| PressInsertError::Database(e))?;

        Self::configure_connection(&conn).map_err(PressInsertError::Database)?;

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
                image_path TEXT,
                video_path TEXT,
                audio_path TEXT,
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
        self.ensure_schema_tables().map_err(PressInsertError::Database)?;
        self.ensure_license_singleton().map_err(PressInsertError::Database)?;
        self.ensure_default_clipboard_library()?;
        Ok(())
    }

    pub(super) fn ensure_default_clipboard_library(&self) -> Result<(), PressInsertError> {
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
            .optional()
            .map_err(PressInsertError::Database)?;

        if existing_clipboard_id.is_some() {
            return Ok(());
        }

        let now = chrono::Utc::now().timestamp();
        self.conn.execute_batch("BEGIN IMMEDIATE TRANSACTION")
            .map_err(PressInsertError::Database)?;

        let operation_result: Result<(), PressInsertError> = (|| {
            self.conn.execute(
                "UPDATE libraries
                 SET position = position + 1,
                     updated_at = ?1",
                params![now],
            ).map_err(PressInsertError::Database)?;

            self.conn.execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES (?1, ?2, 0, ?3, ?4)",
                params![
                    DEFAULT_CLIPBOARD_LIBRARY_NAME,
                    LibraryType::Clipboard,
                    now,
                    now
                ],
            ).map_err(PressInsertError::Database)?;

            Ok(())
        })();

        match operation_result {
            Ok(()) => {
                self.conn.execute_batch("COMMIT").map_err(PressInsertError::Database)?;
                Ok(())
            }
            Err(error) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(error)
            }
        }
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
        let mut schema_version = self.get_schema_version().map_err(PressInsertError::Database)?;
        if schema_version < 1 {
            self.migrate_license_table().map_err(PressInsertError::Database)?;
            self.migrate_contents_rapid_id_column().map_err(PressInsertError::Database)?;
            self.ensure_content_rapid_ids().map_err(PressInsertError::Database)?;
            self.set_schema_version(1).map_err(PressInsertError::Database)?;
            schema_version = 1;
        }

        if schema_version < 2 {
            self.migrate_contents_fingerprint_column().map_err(PressInsertError::Database)?;
            self.set_schema_version(2).map_err(PressInsertError::Database)?;
            schema_version = 2;
        }

        if schema_version < 3 {
            self.migrate_contents_note_columns().map_err(PressInsertError::Database)?;
            self.set_schema_version(3).map_err(PressInsertError::Database)?;
            schema_version = 3;
        }

        if schema_version < 4 {
            self.migrate_contents_video_column().map_err(PressInsertError::Database)?;
            self.set_schema_version(4).map_err(PressInsertError::Database)?;
            schema_version = 4;
        }

        if schema_version < 5 {
            self.migrate_contents_audio_column().map_err(PressInsertError::Database)?;
            self.set_schema_version(5).map_err(PressInsertError::Database)?;
            schema_version = 5;
        }

        if schema_version < 6 {
            self.migrate_contents_tags_column().map_err(PressInsertError::Database)?;
            self.set_schema_version(6).map_err(PressInsertError::Database)?;
            schema_version = 6;
        }

        if schema_version < 7 {
            self.ensure_content_rapid_ids().map_err(PressInsertError::Database)?;
            self.set_schema_version(7).map_err(PressInsertError::Database)?;
            schema_version = 7;
        }

        if schema_version < 8 {
            self.migrate_contents_rapid_id_column().map_err(PressInsertError::Database)?;
            self.ensure_content_rapid_ids().map_err(PressInsertError::Database)?;
            self.set_schema_version(8).map_err(PressInsertError::Database)?;
            schema_version = 8;
        }

        if schema_version < 9 {
            self.repair_out_of_range_and_duplicate_rapid_ids().map_err(PressInsertError::Database)?;
            self.set_schema_version(9).map_err(PressInsertError::Database)?;
            schema_version = 9;
        }

        if schema_version < 10 {
            self.migrate_contents_url_columns().map_err(PressInsertError::Database)?;
            self.set_schema_version(10).map_err(PressInsertError::Database)?;
            schema_version = 10;
        }

        self.create_content_indexes().map_err(PressInsertError::Database)?;

        if schema_version > CURRENT_SCHEMA_VERSION {
            eprintln!(
                "[database] Database schema version ({}) is newer than supported ({})",
                schema_version, CURRENT_SCHEMA_VERSION
            );
        }

        Ok(())
    }

    fn migrate_license_table(&self) -> SqliteResult<()> {
        let has_instance_id: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='instance_id'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_instance_id == 0 {
            self.conn
                .execute("ALTER TABLE license ADD COLUMN instance_id TEXT", [])?;
        }

        let has_deactivated_at: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='deactivated_at'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_deactivated_at == 0 {
            self.conn
                .execute("ALTER TABLE license ADD COLUMN deactivated_at INTEGER", [])?;
        }

        let has_expires_at: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='expires_at'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_expires_at == 0 {
            self.conn
                .execute("ALTER TABLE license ADD COLUMN expires_at INTEGER", [])?;
        }

        let has_consecutive_failures: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='consecutive_failures'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_consecutive_failures == 0 {
            self.conn.execute(
                "ALTER TABLE license ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }

        let has_last_failure_at: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='last_failure_at'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_last_failure_at == 0 {
            self.conn
                .execute("ALTER TABLE license ADD COLUMN last_failure_at INTEGER", [])?;
        }

        let has_deactivation_pending_sync: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='deactivation_pending_sync'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_deactivation_pending_sync == 0 {
            self.conn.execute(
                "ALTER TABLE license ADD COLUMN deactivation_pending_sync INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }

        let has_deactivation_sync_attempts: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='deactivation_sync_attempts'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_deactivation_sync_attempts == 0 {
            self.conn.execute(
                "ALTER TABLE license ADD COLUMN deactivation_sync_attempts INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }

        let has_last_deactivation_sync_error: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('license') WHERE name='last_deactivation_sync_error'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_last_deactivation_sync_error == 0 {
            self.conn.execute(
                "ALTER TABLE license ADD COLUMN last_deactivation_sync_error TEXT",
                [],
            )?;
        }

        Ok(())
    }

    fn migrate_contents_rapid_id_column(&self) -> SqliteResult<()> {
        let has_rapid_id: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='rapid_id'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        let has_display_id: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='display_id'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_display_id", [])?;
        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_library_display_id", [])?;

        if has_rapid_id == 0 {
            if has_display_id > 0 {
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

    fn migrate_contents_fingerprint_column(&self) -> SqliteResult<()> {
        let has_content_fingerprint: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='content_fingerprint'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_content_fingerprint == 0 {
            self.conn.execute(
                "ALTER TABLE contents ADD COLUMN content_fingerprint TEXT",
                [],
            )?;
        }

        Ok(())
    }

    fn migrate_contents_note_columns(&self) -> SqliteResult<()> {
        let has_note_text: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='note_text'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_note_text == 0 {
            self.conn
                .execute("ALTER TABLE contents ADD COLUMN note_text TEXT", [])?;
        }

        Ok(())
    }

    fn migrate_contents_video_column(&self) -> SqliteResult<()> {
        let has_video_path: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='video_path'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_video_path == 0 {
            self.conn
                .execute("ALTER TABLE contents ADD COLUMN video_path TEXT", [])?;
        }

        Ok(())
    }

    fn migrate_contents_audio_column(&self) -> SqliteResult<()> {
        let has_audio_path: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='audio_path'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_audio_path == 0 {
            self.conn
                .execute("ALTER TABLE contents ADD COLUMN audio_path TEXT", [])?;
        }

        Ok(())
    }

    fn migrate_contents_tags_column(&self) -> SqliteResult<()> {
        let has_tags: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='tags'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_tags == 0 {
            self.conn.execute(
                "ALTER TABLE contents ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'",
                [],
            )?;
        }

        self.conn
            .execute("UPDATE contents SET content_fingerprint = NULL", [])?;

        Ok(())
    }

    fn migrate_contents_url_columns(&self) -> SqliteResult<()> {
        let has_url_value: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='url_value'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_url_value == 0 {
            self.conn
                .execute("ALTER TABLE contents ADD COLUMN url_value TEXT", [])?;
        }

        let has_thumbnail_path: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('contents') WHERE name='thumbnail_path'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if has_thumbnail_path == 0 {
            self.conn
                .execute("ALTER TABLE contents ADD COLUMN thumbnail_path TEXT", [])?;
        }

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
        self.ensure_default_clipboard_library()
            .map_err(|e| match e {
                PressInsertError::Database(e) => e,
                other => rusqlite::Error::InvalidPath(std::path::PathBuf::from(other.to_string())),
            })?;

        Ok(())
    }
}

pub async fn reset_database(_app_handle: AppHandle) -> Result<(), PressInsertError> {
    #[cfg(debug_assertions)]
    {
        crate::database::with_database_write(&_app_handle, |db| {
            db.reset_database().map_err(PressInsertError::Database)
        })
    }

    #[cfg(not(debug_assertions))]
    {
        Err(PressInsertError::PermissionDenied(
            "Database reset is only available in development builds".to_string(),
        ))
    }
}
