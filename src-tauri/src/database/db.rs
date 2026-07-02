use rusqlite::Connection;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Manager, Runtime};

use super::constants::*;
use crate::error::PressInsertError;

pub struct Database {
    pub(super) conn: Connection,
}

pub struct DatabaseState {
    database: Mutex<Database>,
}

impl Database {
    pub(crate) fn conn(&self) -> &Connection {
        &self.conn
    }
}

impl DatabaseState {
    pub fn new<R: Runtime>(app_handle: &AppHandle<R>) -> Result<Self, PressInsertError> {
        let database = Database::init(app_handle)?;
        database.create_tables()?;
        database.run_migrations()?;

        Ok(Self {
            database: Mutex::new(database),
        })
    }

    /// Creates an in-memory database state for integration tests.
    ///
    /// This bypasses the on-disk `app_data_dir` path resolution and returns a
    /// fully migrated database backed by an in-memory SQLite connection. The
    /// resulting state is suitable for managing as Tauri state in tests.
    ///
    /// Note: WAL mode pragma (set in `configure_connection`) is a no-op for
    /// in-memory databases — SQLite ignores it silently.
    pub fn in_memory() -> Result<Self, PressInsertError> {
        let conn = rusqlite::Connection::open_in_memory()?;
        Database::configure_connection(&conn)?;
        let database = Database { conn };
        database.create_tables()?;
        database.run_migrations()?;
        Ok(Self {
            database: Mutex::new(database),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, Database>, PressInsertError> {
        self.database
            .lock()
            .map_err(|_| PressInsertError::Internal("Database state lock poisoned".to_string()))
    }

    /// Executes an operation with a reference to the underlying SQLite connection.
    ///
    /// Primarily intended for integration tests that need to seed data directly
    /// without going through the command layer.
    #[cfg(not(feature = "tauri-test"))]
    #[allow(dead_code)]
    pub(crate) fn with_connection<T, F>(&self, operation: F) -> Result<T, PressInsertError>
    where
        F: FnOnce(&rusqlite::Connection) -> Result<T, PressInsertError>,
    {
        let db = self.lock()?;
        operation(db.conn())
    }

    #[cfg(feature = "tauri-test")]
    pub fn with_connection<T, F>(&self, operation: F) -> Result<T, PressInsertError>
    where
        F: FnOnce(&rusqlite::Connection) -> Result<T, PressInsertError>,
    {
        let db = self.lock()?;
        operation(db.conn())
    }
}

/// Acquire a read lock and execute `operation`.
///
/// NOTE: Currently backed by `Mutex` (not `RwLock`) because
/// `rusqlite::Connection` is `!Sync`, which prevents `RwLock<Database>` from
/// satisfying Tauri's `State<T: Send + Sync>` bound. The function name
/// documents the *intent* — all callers that only read data should use this
/// variant. If rusqlite ever becomes `Sync`, this can be upgraded to a true
/// `RwLock` without changing call sites.
pub fn with_database_read<R, T, F>(
    app_handle: &AppHandle<R>,
    operation: F,
) -> Result<T, PressInsertError>
where
    R: Runtime,
    F: FnOnce(&Database) -> Result<T, PressInsertError>,
{
    let state = app_handle.try_state::<DatabaseState>().ok_or_else(|| {
        PressInsertError::Internal("Database state is not initialized".to_string())
    })?;
    let database = state.lock()?;
    operation(&database)
}

/// Acquire a write lock and execute `operation`.
pub fn with_database_write<R, T, F>(
    app_handle: &AppHandle<R>,
    operation: F,
) -> Result<T, PressInsertError>
where
    R: Runtime,
    F: FnOnce(&Database) -> Result<T, PressInsertError>,
{
    let state = app_handle.try_state::<DatabaseState>().ok_or_else(|| {
        PressInsertError::Internal("Database state is not initialized".to_string())
    })?;
    let database = state.lock()?;
    operation(&database)
}

/// Backward-compatible alias for `with_database_write`.
pub fn with_database<R, T, F>(
    app_handle: &AppHandle<R>,
    operation: F,
) -> Result<T, PressInsertError>
where
    R: Runtime,
    F: FnOnce(&Database) -> Result<T, PressInsertError>,
{
    with_database_write(app_handle, operation)
}

pub(crate) fn capped_library_item_limit(
    library_type: super::library_type::LibraryType,
) -> Option<usize> {
    match library_type {
        super::library_type::LibraryType::Clipboard | super::library_type::LibraryType::Custom => {
            Some(MAX_LIBRARY_CONTENT_ITEMS)
        }
    }
}

pub(crate) fn enforce_library_item_limit_with_cleanup(
    db: &Database,
    library_id: i64,
    app_data_dir: &Path,
) -> Result<(), PressInsertError> {
    let library = db
        .get_library(library_id)
        .map_err(PressInsertError::Database)?;
    let Some(limit) = capped_library_item_limit(library.library_type) else {
        return Ok(());
    };

    let content_count = db
        .count_contents(library_id)
        .map_err(PressInsertError::Database)? as usize;
    if content_count <= limit {
        return Ok(());
    }

    let count_to_delete = content_count - limit;
    let oldest_content_ids = db
        .get_oldest_content_ids(library_id, count_to_delete)
        .map_err(PressInsertError::Database)?;

    for content_id in oldest_content_ids {
        db.delete_content_with_image_cleanup(content_id, app_data_dir)?;
    }

    Ok(())
}
