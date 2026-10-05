use r2d2::ManageConnection;
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

use super::constants::*;
use crate::error::PressInsertError;

// ── Connection manager ──────────────────────────────────────────────────────

/// r2d2 connection manager that produces pre-configured SQLite connections.
///
/// Each connection is configured with WAL mode, busy timeout, foreign-key
/// enforcement, and `synchronous = NORMAL` — the same pragmas previously
/// applied to the single shared connection. Because WAL mode allows
/// concurrent readers alongside a single writer, the pool enables real
/// read concurrency that the previous `Mutex<Connection>` design could not.
///
/// File-backed pools (production) share a single database file; every
/// connection sees the same schema and data. In-memory pools (tests) are
/// limited to `max_size(1)` so the single connection's schema is not lost
/// when a new connection is created.
pub(crate) struct DbConnectionManager {
    path: Option<PathBuf>,
}

impl DbConnectionManager {
    pub(crate) fn file(path: PathBuf) -> Self {
        Self { path: Some(path) }
    }

    pub(crate) fn memory() -> Self {
        Self { path: None }
    }
}

impl ManageConnection for DbConnectionManager {
    type Connection = Connection;
    type Error = rusqlite::Error;

    fn connect(&self) -> Result<Connection, rusqlite::Error> {
        let conn = match &self.path {
            Some(path) => Connection::open(path)?,
            None => Connection::open_in_memory()?,
        };
        Database::configure_connection(&conn)?;
        Ok(conn)
    }

    fn is_valid(&self, conn: &mut Connection) -> Result<(), rusqlite::Error> {
        conn.query_row("SELECT 1", [], |_| Ok(()))
    }

    fn has_broken(&self, _conn: &mut Connection) -> bool {
        false
    }
}

// ── Pooled connection alias ─────────────────────────────────────────────────

pub(crate) type PooledConn = r2d2::PooledConnection<DbConnectionManager>;

// ── Database wrapper ────────────────────────────────────────────────────────

/// Thin wrapper around a pooled SQLite connection.
///
/// All repository methods (`impl Database` in sibling modules) access
/// `self.conn` directly. Because `PooledConn` implements `Deref<Target =
/// Connection>`, every `self.conn.execute(…)`, `self.conn.query_row(…)`,
/// and `self.conn.unchecked_transaction()` call works unchanged.
pub struct Database {
    pub(crate) conn: PooledConn,
}

// ── Pool-backed state ───────────────────────────────────────────────────────

/// Connection-pool-backed database state registered as Tauri managed state.
///
/// Replaces the previous `Mutex<Database>` design. `with_database` borrows a
/// connection from the pool for the duration of the closure, allowing
/// concurrent reads (WAL mode) while writes serialize at the SQLite level.
pub struct DatabaseState {
    pool: r2d2::Pool<DbConnectionManager>,
}

impl DatabaseState {
    /// Maximum number of concurrent connections in the production pool.
    ///
    /// 8 is sufficient for a desktop app: the clipboard monitor, UI
    /// commands, and background services can all proceed in parallel
    /// without exhausting the pool. SQLite WAL mode serializes writes
    /// internally, so additional connections beyond the write workload
    /// primarily serve concurrent readers.
    const POOL_MAX_SIZE: u32 = 8;

    pub fn new<R: Runtime>(app_handle: &AppHandle<R>) -> Result<Self, PressInsertError> {
        let _media = super::content_repository::media::lock_media_lifecycle();
        let db_path = Database::get_db_path(app_handle)?;
        let manager = DbConnectionManager::file(db_path);
        let pool = r2d2::Pool::builder()
            .max_size(Self::POOL_MAX_SIZE)
            .build(manager)
            .map_err(|e| PressInsertError::Internal(format!("Failed to create DB pool: {e}")))?;

        // Initialize schema using the first connection, then return it.
        let conn = pool.get().map_err(|e| {
            PressInsertError::Internal(format!("Failed to acquire DB connection: {e}"))
        })?;
        let db = Database { conn };
        db.create_tables()?;
        db.retry_pending_media_cleanup(&app_data_dir(app_handle)?)?;
        drop(db); // Return connection to pool.

        Ok(Self { pool })
    }

    /// Creates an in-memory database state for integration tests.
    ///
    /// Uses `max_size(1)` because each in-memory SQLite connection gets its
    /// own isolated database — a larger pool would yield connections with
    /// no schema. The single connection is reused for all operations.
    pub fn in_memory() -> Result<Self, PressInsertError> {
        let manager = DbConnectionManager::memory();
        let pool = r2d2::Pool::builder()
            .max_size(1)
            .build(manager)
            .map_err(|e| PressInsertError::Internal(format!("Failed to create DB pool: {e}")))?;

        let conn = pool.get().map_err(|e| {
            PressInsertError::Internal(format!("Failed to acquire DB connection: {e}"))
        })?;
        let db = Database { conn };
        db.create_tables()?;
        drop(db);

        Ok(Self { pool })
    }

    /// Borrows a connection from the pool and passes it to `operation`.
    ///
    /// Intended for integration tests that need direct `&Connection` access
    /// without the `Database` wrapper.
    pub fn with_connection<T, F>(&self, operation: F) -> Result<T, PressInsertError>
    where
        F: FnOnce(&rusqlite::Connection) -> Result<T, PressInsertError>,
    {
        let conn = self.pool.get().map_err(|e| {
            PressInsertError::Internal(format!("Failed to acquire DB connection: {e}"))
        })?;
        // Deref coercion: &PooledConn → &Connection.
        operation(&conn)
    }
}

/// Acquire a connection from the pool and execute `operation`.
///
/// The connection is automatically returned to the pool when the `Database`
/// wrapper (and its `PooledConn`) is dropped at the end of the closure.
pub fn with_database<R, T, F>(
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
    let conn = state
        .pool
        .get()
        .map_err(|e| PressInsertError::Internal(format!("Failed to acquire DB connection: {e}")))?;
    let db = Database { conn };
    operation(&db)
}

// ── Test helpers ────────────────────────────────────────────────────────────

/// Create a `Database` backed by a fresh in-memory SQLite connection.
///
/// Each call produces an isolated database. The underlying `r2d2::Pool`
/// (max_size 1) stays alive for as long as the `PooledConn` exists, so the
/// returned `Database` is self-contained.
#[cfg(test)]
pub(crate) fn test_database() -> Database {
    let manager = DbConnectionManager::memory();
    let pool = r2d2::Pool::builder()
        .max_size(1)
        .build(manager)
        .expect("in-memory pool should build");
    let conn = pool.get().expect("pool should yield a connection");
    let db = Database { conn };
    db.create_tables().expect("tables should be created");
    db
}

/// Create a `Database` backed by a file-based SQLite connection.
///
/// Used by concurrency tests that open multiple independent connections to
/// the same database file. Each call creates a new pool (max_size 1) and
/// borrows its single connection. WAL mode (set by `configure_connection`
/// inside the manager) allows multiple readers + one writer across pools.
#[cfg(test)]
pub(crate) fn test_file_database(db_path: &Path) -> Database {
    let manager = DbConnectionManager::file(db_path.to_path_buf());
    let pool = r2d2::Pool::builder()
        .max_size(1)
        .build(manager)
        .expect("file-backed pool should build");
    let conn = pool.get().expect("pool should yield a connection");
    Database { conn }
}

// ── Helpers (unchanged) ─────────────────────────────────────────────────────

pub(crate) fn capped_library_item_limit(
    library_type: super::library_type::LibraryType,
) -> Option<usize> {
    match library_type {
        super::library_type::LibraryType::Clipboard | super::library_type::LibraryType::Custom => {
            Some(MAX_LIBRARY_CONTENT_ITEMS)
        }
    }
}

pub(crate) fn app_data_dir<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<PathBuf, PressInsertError> {
    app_handle.path().app_data_dir().map_err(|error| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", error))
    })
}

pub(crate) fn enforce_library_item_limit_with_cleanup(
    db: &Database,
    library_id: i64,
    app_data_dir: &Path,
) -> Result<(), PressInsertError> {
    let library = db.get_library(library_id)?;
    let Some(limit) = capped_library_item_limit(library.library_type) else {
        return Ok(());
    };

    let content_count = db.count_contents(library_id)? as usize;
    if content_count <= limit {
        return Ok(());
    }

    let count_to_delete = content_count - limit;
    let oldest_content_ids = db.get_oldest_content_ids(library_id, count_to_delete)?;

    for content_id in oldest_content_ids {
        db.delete_content_with_file_cleanup(content_id, app_data_dir)?;
    }

    Ok(())
}

#[cfg(test)]
pub(crate) fn test_file_databases(path: &Path, count: u32) -> Vec<Database> {
    let pool = r2d2::Pool::builder()
        .max_size(count)
        .build(DbConnectionManager::file(path.to_path_buf()))
        .unwrap();
    let first = Database {
        conn: pool.get().unwrap(),
    };
    first.create_tables().unwrap();
    let mut databases = vec![first];
    for _ in 1..count {
        databases.push(Database {
            conn: pool.get().unwrap(),
        });
    }
    databases
}
