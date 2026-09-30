//! Content service — wraps `content_repository` calls for complex operations.
//!
//! Provides business-semantic functions for saving clipboard content to the
//! database. Used by `clipboard/` modules to avoid direct `with_database` calls.

use std::path::Path;
use tauri::{AppHandle, Runtime};

use super::db;
use crate::database;
use crate::database::{Content, LibraryType};
use crate::error::PressInsertError;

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

    let library = db.create_library(
        database::CreateLibraryInput {
            name: database::DEFAULT_CLIPBOARD_LIBRARY_NAME.to_string(),
            library_type: LibraryType::Clipboard,
        },
        /* is_premium */ false,
    )?;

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

    database::with_database(app_handle, |db| {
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

    database::with_database(app_handle, |db| {
        let lib_id = get_or_create_clipboard_library(db)?;
        db.create_url_content_replacing_duplicates(lib_id, url, app_data_dir)
            .map_err(PressInsertError::Internal)?;
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)?;
        Ok(Some(lib_id))
    })
    .map_err(|e| e.to_string())
}

/// Persist clipboard file content with deduplication by `file_path`.
///
/// `file_path` may be either a user's original file (from Finder/Explorer
/// copy — `ClipboardContent::FilePath`) or an app-materialized file (from
/// a screenshot — `ClipboardContent::BinaryFile`). The path is stored
/// as-is; no file is copied.
///
/// If an existing record with the same `file_path` is found, it is moved
/// to the top. If the input was an app-materialized file and a duplicate
/// was found, the orphan is cleaned up (only deletes files within
/// `app_data_dir`). If no duplicate exists, a new record is created.
///
/// Returns `Some(library_id)` on success.
pub fn create_clipboard_file_content<R: Runtime>(
    app_handle: &AppHandle<R>,
    app_data_dir: &Path,
    file_path: &str,
    content_fingerprint: Option<&str>,
) -> Result<Option<i64>, String> {
    database::with_database(app_handle, |db| {
        let lib_id = get_or_create_clipboard_library(db)?;
        let content = db
            .create_file_content_replacing_duplicates(
                lib_id,
                file_path,
                content_fingerprint,
                app_data_dir,
            )
            .map_err(PressInsertError::Internal)?;
        // Dedup may have found an existing record with a different path.
        // cleanup_unreferenced_file only deletes files within app_data_dir,
        // so user's original files (FilePath) are safe.
        if content.file_path.as_deref() != Some(file_path) {
            db.cleanup_unreferenced_file(file_path, app_data_dir);
        }
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)?;
        Ok(Some(lib_id))
    })
    .map_err(|e| e.to_string())
}

/// Move an existing file content record to the top by content fingerprint,
/// without writing a new file or creating a new record.
///
/// Called when the clipboard change count changed but the content hash
/// matches the last saved hash — the user re-copied the same image.
/// Returns false when the record was deleted or moved out of clipboard history.
pub fn move_clipboard_file_content_to_top<R: Runtime>(
    app_handle: &AppHandle<R>,
    content_fingerprint: &str,
) -> Result<bool, String> {
    database::with_database(app_handle, |db| {
        let lib_id = get_or_create_clipboard_library(db)?;
        let moved = db
            .move_file_content_to_top_by_fingerprint(lib_id, content_fingerprint)
            .map_err(PressInsertError::Internal)?;
        Ok(moved.is_some())
    })
    .map_err(|e| e.to_string())
}

/// Used by the pi_trigger module to look up content by Rapid tokens (ID or alias).
pub fn get_contents_by_tokens<R: Runtime>(
    app_handle: &AppHandle<R>,
    tokens: &[crate::insert_types::RapidToken],
) -> Result<Vec<Content>, String> {
    db(app_handle, |db| db.get_contents_by_tokens(tokens))
}

/// Get a single content by its ID.
///
/// Used by the shortcut module to retrieve content for copy-and-paste operations.
pub fn get_content<R: Runtime>(
    app_handle: &AppHandle<R>,
    content_id: i64,
) -> Result<Content, String> {
    db(app_handle, |db| db.get_content(content_id))
}

/// Count custom libraries.
///
/// Used by the export module to get the total number of custom libraries.
pub fn count_custom_libraries<R: Runtime>(app_handle: &AppHandle<R>) -> Result<usize, String> {
    db(app_handle, |db| db.count_custom_libraries())
}

/// Count contents in custom libraries.
///
/// Used by the export module to get the total number of contents in custom libraries.
pub fn count_custom_contents<R: Runtime>(app_handle: &AppHandle<R>) -> Result<usize, String> {
    db(app_handle, |db| db.count_custom_contents())
}

/// Get custom libraries with their metadata for export.
///
/// Returns a vector of tuples: (id, name, position, created_at, updated_at).
#[allow(clippy::type_complexity)]
pub fn get_custom_libraries_for_export<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<Vec<(i64, String, i64, i64, i64)>, String> {
    db(app_handle, |db| db.get_custom_libraries_for_export())
}

/// Get contents for export by library ID.
///
/// Returns a vector of tuples with content metadata for export.
#[allow(clippy::type_complexity)]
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
        Option<String>,
    )>,
    String,
> {
    db(app_handle, |db| db.get_contents_for_export(library_id))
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
        f(&db.conn).map_err(PressInsertError::Internal)
    })
    .map_err(|e| e.to_string())
}
