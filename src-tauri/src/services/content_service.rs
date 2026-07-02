//! Content service — wraps `content_repository` calls for complex operations.
//!
//! Provides business-semantic functions for saving clipboard content to the
//! database. Used by `clipboard/` modules to avoid direct `with_database` calls.

use std::path::Path;
use tauri::{AppHandle, Runtime};

use crate::database;
use crate::database::{Content, LibraryType};
use crate::error::PressInsertError;

/// Name of the clipboard-history library.
const CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";

// ── Helpers ──────────────────────────────────────────────────────────────────

/// Get the clipboard library ID, creating the library if it does not exist.
///
/// This is a single `with_database` call that wraps both the lookup and the
/// optional create+position steps.
fn get_or_create_clipboard_library(db: &database::Database) -> Result<i64, PressInsertError> {
    let libraries = db.get_libraries().map_err(PressInsertError::Database)?;

    if let Some(lib) = libraries.iter().find(|l| l.library_type.is_clipboard()) {
        return Ok(lib.id);
    }

    let library = db
        .create_library(
            database::CreateLibraryInput {
                name: CLIPBOARD_LIBRARY_NAME.to_string(),
                library_type: LibraryType::Clipboard,
            },
            /* is_premium */ false,
        )
        .map_err(PressInsertError::from)?;

    db.update_library_position(database::UpdateLibraryPositionInput {
        id: library.id,
        position: 0,
    })
    .map_err(PressInsertError::Database)?;

    Ok(library.id)
}

// ── Public API ───────────────────────────────────────────────────────────────

/// Persist clipboard text content with deduplication.
///
/// Internally looks up (or creates) the clipboard-history library, creates the
/// text content replacing any duplicate, and enforces the per-library item
/// limit.
///
/// Returns `Some(library_id)` on success, or `None` if the text was empty.
pub fn create_clipboard_text_content<R: Runtime>(
    app_handle: &AppHandle<R>,
    app_data_dir: &Path,
    text: &str,
) -> Result<Option<i64>, String> {
    if text.trim().is_empty() {
        return Ok(None);
    }

    let text = database::truncate_at_char_boundary(text, database::MAX_TEXT_LENGTH);

    database::with_database_write(app_handle, |db| {
        let lib_id = get_or_create_clipboard_library(db)?;
        db.create_text_content_replacing_duplicates(lib_id, text, app_data_dir)
            .map_err(PressInsertError::Internal)?;
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)?;
        Ok(Some(lib_id))
    })
    .map_err(|e| e.to_string())
}

/// Persist clipboard URL content with deduplication.
///
/// Internally looks up (or creates) the clipboard-history library, creates the
/// URL content replacing any duplicate, and enforces the per-library item
/// limit.
///
/// Returns `Some(library_id)` on success.
pub fn create_clipboard_url_content<R: Runtime>(
    app_handle: &AppHandle<R>,
    app_data_dir: &Path,
    url: &str,
) -> Result<Option<i64>, String> {
    let url = database::truncate_at_char_boundary(url, database::MAX_TEXT_LENGTH);

    database::with_database_write(app_handle, |db| {
        let lib_id = get_or_create_clipboard_library(db)?;
        db.create_url_content_replacing_duplicates(lib_id, url, app_data_dir)
            .map_err(PressInsertError::Internal)?;
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)?;
        Ok(Some(lib_id))
    })
    .map_err(|e| e.to_string())
}

/// Persist clipboard FILE content with deduplication by `file_path`.
///
/// If an existing record with the same `file_path` is found, it is moved to
/// the top and the newly written file (at `written_file_path`) is cleaned up
/// as an orphan. If no duplicate exists, a new record is created.
///
/// Returns `Some(library_id)` on success.
pub fn create_clipboard_file_content<R: Runtime>(
    app_handle: &AppHandle<R>,
    app_data_dir: &Path,
    file_path: &str,
) -> Result<Option<i64>, String> {
    database::with_database_write(app_handle, |db| {
        let lib_id = get_or_create_clipboard_library(db)?;
        let content = db
            .create_file_content_replacing_duplicates(lib_id, file_path, app_data_dir)
            .map_err(PressInsertError::Internal)?;
        // If the dedup moved an existing record to top (its file_path differs
        // from what we just wrote), the written file is now orphaned.
        if content.file_path.as_deref() != Some(file_path) {
            db.cleanup_unreferenced_file(file_path, app_data_dir);
        }
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)?;
        Ok(Some(lib_id))
    })
    .map_err(|e| e.to_string())
}

/// Used by the pi_trigger module to look up content for direct insert operations.
pub fn get_contents_by_rapid_ids<R: Runtime>(
    app_handle: &AppHandle<R>,
    rapid_ids: &[i64],
) -> Result<Vec<Content>, String> {
    database::with_database_read(app_handle, |db| {
        db.get_contents_by_rapid_ids(rapid_ids)
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Get a single content by its ID.
///
/// Used by the shortcut module to retrieve content for copy-and-paste operations.
pub fn get_content<R: Runtime>(
    app_handle: &AppHandle<R>,
    content_id: i64,
) -> Result<Content, String> {
    database::with_database_read(app_handle, |db| {
        db.get_content(content_id)
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Count custom libraries.
///
/// Used by the export module to get the total number of custom libraries.
pub fn count_custom_libraries<R: Runtime>(app_handle: &AppHandle<R>) -> Result<usize, String> {
    database::with_database_read(app_handle, |db| {
        db.count_custom_libraries()
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Count contents in custom libraries.
///
/// Used by the export module to get the total number of contents in custom libraries.
pub fn count_custom_contents<R: Runtime>(app_handle: &AppHandle<R>) -> Result<usize, String> {
    database::with_database_read(app_handle, |db| {
        db.count_custom_contents()
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Get custom libraries with their metadata for export.
///
/// Returns a vector of tuples: (id, name, position, created_at, updated_at).
pub fn get_custom_libraries_for_export<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<Vec<(i64, String, i64, i64, i64)>, String> {
    database::with_database_read(app_handle, |db| {
        db.get_custom_libraries_for_export()
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Get contents for export by library ID.
///
/// Returns a vector of tuples with content metadata for export.
pub fn get_contents_for_export<R: Runtime>(
    app_handle: &AppHandle<R>,
    library_id: i64,
) -> Result<
    Vec<(
        i64,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        i32,
        i64,
        i64,
        i64,
        Option<String>,
        Option<String>,
    )>,
    String,
> {
    database::with_database_read(app_handle, |db| {
        db.get_contents_for_export(library_id)
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Get contents for bundle export by library ID.
///
/// Returns a vector of tuples with content metadata for bundle export.
pub fn get_contents_for_bundle_export<R: Runtime>(
    app_handle: &AppHandle<R>,
    library_id: i64,
) -> Result<
    Vec<(
        i64,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        i32,
        i64,
        i64,
        i64,
        Option<String>,
        Option<String>,
    )>,
    String,
> {
    database::with_database_read(app_handle, |db| {
        db.get_contents_for_bundle_export(library_id)
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Execute import operation within a transaction.
///
/// This method provides access to the database connection for import operations
/// that require transactional support.
pub fn execute_import<R: Runtime, F, T>(app_handle: &AppHandle<R>, f: F) -> Result<T, String>
where
    F: FnOnce(&rusqlite::Connection) -> Result<T, String>,
{
    database::with_database(app_handle, |db| {
        let conn = db.conn();
        f(conn).map_err(PressInsertError::Internal)
    })
    .map_err(|e| e.to_string())
}
