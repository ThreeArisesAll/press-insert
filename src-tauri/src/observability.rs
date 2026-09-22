//! Observability infrastructure: structured logging and database auto-backup.
//!
//! - Initializes `tracing-subscriber` with file output and console output.
//! - Filters sensitive fields (clipboard content) from log output.
//! - Provides database auto-backup on startup.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::backup::{Backup, StepResult};
use rusqlite::{Connection, OpenFlags};
use tracing_appender::non_blocking::WorkerGuard;
use tracing_appender::rolling;
use tracing_subscriber::{fmt, layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

/// Holds the `WorkerGuard` for the non-blocking file log writer so it can be
/// explicitly flushed on fatal startup errors.
///
/// `tracing_appender::non_blocking` writes to a background thread via a
/// channel.  The `WorkerGuard` flushes that channel on drop.  Previously the
/// guard was `std::mem::forget`-ed, which means `std::process::exit()` would
/// kill the worker thread before pending log lines reached the file.  Storing
/// it here lets [`flush_logs`] drain the channel before an abrupt exit.
static LOG_GUARD: Mutex<Option<WorkerGuard>> = Mutex::new(None);

/// Maximum number of database backups to retain.
const MAX_BACKUPS: usize = 5;

/// Backup interval: run backup if the last backup is older than 1 day.
const BACKUP_INTERVAL_SECS: i64 = 24 * 60 * 60;

/// Bound startup delay if another process temporarily holds the database.
const BACKUP_BUSY_RETRIES: usize = 20;

const BACKUP_BUSY_RETRY_DELAY: Duration = Duration::from_millis(25);

/// Number of days to retain daily-rotated log files.
const MAX_LOG_RETENTION_DAYS: u64 = 30;

/// Platform-specific log directory path.
///
/// - macOS:   `~/Library/Logs/PressInsert`
/// - Windows: `%LOCALAPPDATA%/PressInsert/Logs`
/// - Linux:   `~/.local/share/PressInsert/logs`
/// - Fallback: system temp dir
pub fn log_dir_path() -> anyhow::Result<PathBuf> {
    if let Some(root) = crate::persistence::e2e_data_dir_override()? {
        return Ok(root.join("logs"));
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return Ok(PathBuf::from(home)
                .join("Library")
                .join("Logs")
                .join("PressInsert"));
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return Ok(PathBuf::from(local).join("PressInsert").join("Logs"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return Ok(PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("PressInsert")
                .join("logs"));
        }
    }
    Ok(std::env::temp_dir().join("PressInsert"))
}

/// Initialize the tracing subscriber with file and console layers.
///
/// Log file is written to [`log_dir_path`] with daily rotation.
/// - Release builds: INFO level
/// - Debug builds: DEBUG level
///
/// The `PI_LOG` environment variable can override the log level
/// (e.g., `PI_LOG=debug`).
pub fn init_logging() -> Result<(), Box<dyn std::error::Error>> {
    // `.init()` bridges `log` crate macros into tracing automatically
    // (tracing-subscriber's "tracing-log" default feature).
    let log_dir = log_dir_path()?;
    fs::create_dir_all(&log_dir)?;

    // Determine default log level based on build profile
    let default_level = if cfg!(debug_assertions) {
        "debug"
    } else {
        "info"
    };

    // Allow env override: PI_LOG=trace, etc.
    let env_filter =
        EnvFilter::try_from_env("PI_LOG").unwrap_or_else(|_| EnvFilter::new(default_level));

    // File layer — daily rotation (old files pruned to 30 days below)
    let file_appender = rolling::RollingFileAppender::builder()
        .rotation(rolling::Rotation::DAILY)
        .filename_prefix("pi.log")
        .build(&log_dir)?;
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);
    // Store the guard so `flush_logs()` can drain the channel before an
    // abrupt `std::process::exit()`.  The guard lives for the process
    // lifetime (it is only taken out by `flush_logs`).
    *LOG_GUARD.lock().unwrap_or_else(|e| e.into_inner()) = Some(guard);

    let file_layer = fmt::layer()
        .with_writer(non_blocking)
        .with_ansi(false)
        .with_target(true)
        .with_thread_ids(true)
        .with_file(true)
        .with_line_number(true);

    // Console layer — stderr for errors/info, respects RUST_LOG
    let console_layer = fmt::layer()
        .with_writer(std::io::stderr)
        .with_ansi(true)
        .with_target(false);

    tracing_subscriber::registry()
        .with(env_filter)
        .with(file_layer)
        .with(console_layer)
        .try_init()
        .map_err(|error| std::io::Error::other(format!("Initialize logging: {error}")))?;

    tracing::info!(
        log_dir = %log_dir.display(),
        level = default_level,
        "Logging initialized"
    );

    // Prune log files older than the retention window.
    prune_old_logs(&log_dir);
    Ok(())
}

/// Flush all pending non-blocking log writes to the log file.
///
/// Drops the stored `WorkerGuard`, which signals the background writer thread
/// to drain its channel and exit.  Intended to be called **once**, right
/// before `std::process::exit()` on a fatal error path, so that the final
/// `tracing::error!` message is not lost.
///
/// After this call the file layer is shut down; the console (stderr) layer
/// continues to work synchronously.
pub fn flush_logs() {
    if let Some(guard) = LOG_GUARD.lock().unwrap_or_else(|e| e.into_inner()).take() {
        drop(guard);
    }
}

/// Delete daily-rotated log files older than `MAX_LOG_RETENTION_DAYS` days.
///
/// Matches files named `pi.log*` (the active log and its rotated
/// siblings `pi.log.YYYY-MM-DD`). Age is determined by modification
/// time, so the active log file is never deleted.
fn prune_old_logs(log_dir: &Path) {
    let Ok(entries) = fs::read_dir(log_dir) else {
        return;
    };

    let cutoff = std::time::SystemTime::now()
        - std::time::Duration::from_secs(MAX_LOG_RETENTION_DAYS * 24 * 60 * 60);

    for entry in entries.flatten() {
        let path = entry.path();
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !file_name.starts_with("pi.log") {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        if modified < cutoff {
            if let Err(e) = fs::remove_file(&path) {
                tracing::warn!(path = %path.display(), error = %e, "Failed to remove old log file");
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Sensitive data protection
//
// Clipboard content (text_value, content fields) is never logged via tracing
// macros. All logging sites use structured fields that exclude actual content.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Database auto-backup
// ---------------------------------------------------------------------------

/// Run database auto-backup on startup.
///
/// Backs up `<app_data_dir>/pi.db` to `<app_data_dir>/backups/`.
/// - Skips if a backup exists that is less than 1 day old.
/// - Retains only the 5 most recent backups.
pub fn maybe_backup_database(app_data_dir: &Path) {
    let db_path = app_data_dir.join("pi.db");
    if !db_path.exists() {
        return;
    }

    let backup_dir = app_data_dir.join("backups");
    if let Err(e) = fs::create_dir_all(&backup_dir) {
        tracing::error!(error = %e, "Failed to create backup directory");
        return;
    }

    // Check if a recent backup exists
    if has_recent_backup(&backup_dir) {
        tracing::debug!("Recent backup exists, skipping");
        return;
    }

    // Create timestamped backup
    let timestamp = chrono::Utc::now().format("%Y%m%d_%H%M%S");
    let backup_name = format!("pi_{}.db", timestamp);
    let backup_path = backup_dir.join(&backup_name);

    match create_database_snapshot(&db_path, &backup_path) {
        Ok(bytes) => {
            tracing::info!(
                backup = %backup_path.display(),
                bytes = bytes,
                "Database backup created"
            );
        }
        Err(e) => {
            tracing::error!(error = %e, "Failed to backup database");
            if let Err(remove_error) = fs::remove_file(&backup_path) {
                if remove_error.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!(
                        backup = %backup_path.display(),
                        error = %remove_error,
                        "Failed to remove incomplete database backup"
                    );
                }
            }
            return;
        }
    }

    // Prune old backups
    prune_backups(&backup_dir);
}

fn create_database_snapshot(db_path: &Path, backup_path: &Path) -> Result<u64, String> {
    let source = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("Failed to open source database: {error}"))?;
    let mut destination = Connection::open(backup_path)
        .map_err(|error| format!("Failed to create backup database: {error}"))?;
    let backup = Backup::new(&source, &mut destination)
        .map_err(|error| format!("Failed to initialize database backup: {error}"))?;

    let mut blocked_attempts = 0;
    loop {
        match backup
            .step(100)
            .map_err(|error| format!("Failed to copy database pages: {error}"))?
        {
            StepResult::Done => break,
            StepResult::More => blocked_attempts = 0,
            StepResult::Busy | StepResult::Locked => {
                blocked_attempts += 1;
                if blocked_attempts >= BACKUP_BUSY_RETRIES {
                    return Err("Database remained locked while creating backup".to_string());
                }
                std::thread::sleep(BACKUP_BUSY_RETRY_DELAY);
            }
            _ => return Err("Database backup returned an unsupported step result".to_string()),
        }
    }
    drop(backup);

    let integrity: String = destination
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|error| format!("Failed to verify database backup: {error}"))?;
    if integrity != "ok" {
        return Err(format!("Database backup verification failed: {integrity}"));
    }
    drop(destination);

    fs::metadata(backup_path)
        .map(|metadata| metadata.len())
        .map_err(|error| format!("Failed to inspect database backup: {error}"))
}

/// Returns true if a backup file in the directory is newer than `BACKUP_INTERVAL_SECS`.
fn has_recent_backup(backup_dir: &Path) -> bool {
    // ponytail: stdlib SystemTime suffices (matches prune_old_logs); a
    // future-dated mtime still counts as recent since cutoff is in the past.
    let cutoff =
        std::time::SystemTime::now() - std::time::Duration::from_secs(BACKUP_INTERVAL_SECS as u64);

    let Ok(entries) = fs::read_dir(backup_dir) else {
        return false;
    };

    entries.flatten().any(|e| {
        e.path().extension().is_some_and(|ext| ext == "db")
            && fs::metadata(e.path())
                .ok()
                .and_then(|m| m.modified().ok())
                .is_some_and(|t| t >= cutoff)
    })
}

/// Remove backup files beyond the `MAX_BACKUPS` limit, keeping the newest.
fn prune_backups(backup_dir: &Path) {
    let Ok(entries) = fs::read_dir(backup_dir) else {
        return;
    };

    let mut backups: Vec<PathBuf> = entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|ext| ext == "db"))
        .map(|e| e.path())
        .collect();

    if backups.len() <= MAX_BACKUPS {
        return;
    }

    // Sort newest first
    backups.sort_by(|a, b| {
        let a_time = a.metadata().ok().and_then(|m| m.modified().ok());
        let b_time = b.metadata().ok().and_then(|m| m.modified().ok());
        b_time.cmp(&a_time)
    });

    for old_backup in backups.iter().skip(MAX_BACKUPS) {
        if let Err(e) = fs::remove_file(old_backup) {
            tracing::warn!(path = %old_backup.display(), error = %e, "Failed to remove old backup");
        } else {
            tracing::info!(path = %old_backup.display(), "Pruned old backup");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use tempfile::TempDir;

    fn only_backup_path(app_data_dir: &Path) -> PathBuf {
        let backups: Vec<_> = fs::read_dir(app_data_dir.join("backups"))
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "db"))
            .map(|e| e.path())
            .collect();
        assert_eq!(backups.len(), 1);
        backups.into_iter().next().unwrap()
    }

    #[test]
    fn backup_creates_readable_database() {
        let dir = TempDir::new().unwrap();
        let db_path = dir.path().join("pi.db");
        let source = Connection::open(&db_path).unwrap();
        source
            .execute_batch(
                "CREATE TABLE entries (value TEXT NOT NULL);
                 INSERT INTO entries (value) VALUES ('stored');",
            )
            .unwrap();
        drop(source);

        maybe_backup_database(dir.path());

        let backup = Connection::open(only_backup_path(dir.path())).unwrap();
        let value: String = backup
            .query_row("SELECT value FROM entries", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, "stored");
    }

    #[test]
    fn backup_includes_committed_wal_frames() {
        let dir = TempDir::new().unwrap();
        let db_path = dir.path().join("pi.db");
        let source = Connection::open(&db_path).unwrap();
        source
            .execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA wal_autocheckpoint = 0;
                 CREATE TABLE entries (value TEXT NOT NULL);
                 PRAGMA wal_checkpoint(TRUNCATE);
                 INSERT INTO entries (value) VALUES ('latest');",
            )
            .unwrap();
        assert!(dir.path().join("pi.db-wal").exists());

        maybe_backup_database(dir.path());

        let backup = Connection::open(only_backup_path(dir.path())).unwrap();
        let value: String = backup
            .query_row("SELECT value FROM entries", [], |row| row.get(0))
            .unwrap();
        let integrity: String = backup
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, "latest");
        assert_eq!(integrity, "ok");
    }

    #[test]
    fn backup_failure_removes_incomplete_database() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("pi.db"), "not a sqlite database").unwrap();

        maybe_backup_database(dir.path());

        let backups: Vec<_> = fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .flatten()
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "db"))
            .collect();
        assert!(backups.is_empty());
    }

    #[test]
    fn backup_skips_when_no_db() {
        let dir = TempDir::new().unwrap();
        maybe_backup_database(dir.path());

        let backup_dir = dir.path().join("backups");
        assert!(!backup_dir.exists());
    }

    #[test]
    fn prune_keeps_max_backups() {
        let dir = TempDir::new().unwrap();

        // Create 7 backup files with different timestamps
        for i in 0..7 {
            let name = format!("pi_2025010{:02}_000000.db", i);
            let path = dir.path().join(&name);
            fs::write(&path, format!("backup {}", i)).unwrap();
            // Make sure modification times differ
            let time =
                std::time::SystemTime::now() - std::time::Duration::from_secs((7 - i) * 3600);
            filetime::set_file_mtime(&path, filetime::FileTime::from_system_time(time)).ok();
        }

        prune_backups(dir.path());

        let remaining: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "db"))
            .collect();
        assert!(remaining.len() <= MAX_BACKUPS);
    }

    #[test]
    fn has_recent_backup_detects_fresh() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("pi_recent.db");
        fs::write(&path, "recent").unwrap();

        assert!(has_recent_backup(dir.path()));
    }

    #[test]
    fn prune_old_logs_deletes_old_files() {
        let dir = TempDir::new().unwrap();
        let log_dir = dir.path().join("logs");
        fs::create_dir_all(&log_dir).unwrap();

        // Old rotated log (31 days ago) — should be deleted.
        let old_path = log_dir.join("pi.log.2024-01-01");
        fs::write(&old_path, "old").unwrap();
        let old_time =
            std::time::SystemTime::now() - std::time::Duration::from_secs(31 * 24 * 3600);
        filetime::set_file_mtime(&old_path, filetime::FileTime::from_system_time(old_time))
            .unwrap();

        // Recent rotated log (1 day ago) — should be kept.
        let recent_path = log_dir.join("pi.log.2024-06-01");
        fs::write(&recent_path, "recent").unwrap();
        let recent_time = std::time::SystemTime::now() - std::time::Duration::from_secs(24 * 3600);
        filetime::set_file_mtime(
            &recent_path,
            filetime::FileTime::from_system_time(recent_time),
        )
        .unwrap();

        // Active log — should be kept.
        let active_path = log_dir.join("pi.log");
        fs::write(&active_path, "active").unwrap();

        // Unrelated file — should be kept.
        let other_path = log_dir.join("other.log");
        fs::write(&other_path, "other").unwrap();

        prune_old_logs(&log_dir);

        assert!(!old_path.exists(), "old log should be pruned");
        assert!(recent_path.exists(), "recent log should be kept");
        assert!(active_path.exists(), "active log should be kept");
        assert!(other_path.exists(), "unrelated file should be kept");
    }
}
