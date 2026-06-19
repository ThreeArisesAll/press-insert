//! Content service — wraps `content_repository` calls for complex operations.
//!
//! Provides business-semantic functions for saving clipboard content to the
//! database. Used by `clipboard/` modules to avoid direct `with_database` calls.

use std::path::Path;
use tauri::AppHandle;

use crate::database;
use crate::database::{Content, CreateContentInput, LibraryType};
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
pub fn create_clipboard_text_content(
    app_handle: &AppHandle,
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
pub fn create_clipboard_url_content(
    app_handle: &AppHandle,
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

/// Persist clipboard media content (image, video, audio, GIF).
///
/// The caller must provide the `lib_id` obtained from
/// [`get_or_create_clipboard_library`] as well as the already-written media
/// file paths inside `input`.
///
/// Returns `Some(library_id)` on success, or `None` if the content already
/// exists (determined by `create_content` returning an error).
pub fn create_content_with_limit(
    app_handle: &AppHandle,
    app_data_dir: &Path,
    input: CreateContentInput,
) -> Result<Option<i64>, String> {
    database::with_database_write(app_handle, |db| {
        let lib_id = input.library_id;
        if db.create_content(input).is_ok() {
            database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)?;
            Ok(Some(lib_id))
        } else {
            Ok(None)
        }
    })
    .map_err(|e| e.to_string())
}

/// Expose the clipboard library lookup for callers that need `lib_id` before
/// constructing a `CreateContentInput`.
///
/// This is a convenience wrapper over the internal helper but called from
/// the clipboard module.
pub fn find_or_create_clipboard_library(app_handle: &AppHandle) -> Result<i64, String> {
    database::with_database_write(app_handle, |db| get_or_create_clipboard_library(db))
        .map_err(|e| e.to_string())
}

/// Find a URL content in the clipboard library by its URL value.
///
/// Used by the clipboard thumbnail task to resolve the content ID after
/// deduplication may have replaced the original content.
pub fn find_url_content(
    app_handle: &AppHandle,
    library_id: i64,
    url_value: &str,
) -> Result<Option<Content>, String> {
    database::with_database_read(app_handle, |db| {
        db.find_url_content(library_id, url_value)
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Get contents by their Rapid IDs.
///
/// Used by the pi_trigger module to look up content for direct insert operations.
pub fn get_contents_by_rapid_ids(
    app_handle: &AppHandle,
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
pub fn get_content(app_handle: &AppHandle, content_id: i64) -> Result<Content, String> {
    database::with_database_read(app_handle, |db| {
        db.get_content(content_id)
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Count custom libraries.
///
/// Used by the export module to get the total number of custom libraries.
pub fn count_custom_libraries(app_handle: &AppHandle) -> Result<usize, String> {
    database::with_database_read(app_handle, |db| {
        db.count_custom_libraries()
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Count contents in custom libraries.
///
/// Used by the export module to get the total number of contents in custom libraries.
pub fn count_custom_contents(app_handle: &AppHandle) -> Result<usize, String> {
    database::with_database_read(app_handle, |db| {
        db.count_custom_contents()
            .map_err(PressInsertError::Database)
    })
    .map_err(|e| e.to_string())
}

/// Get custom libraries with their metadata for export.
///
/// Returns a vector of tuples: (id, name, position, created_at, updated_at).
pub fn get_custom_libraries_for_export(
    app_handle: &AppHandle,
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
pub fn get_contents_for_export(
    app_handle: &AppHandle,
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
pub fn get_contents_for_bundle_export(
    app_handle: &AppHandle,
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
pub fn execute_import<F, R>(app_handle: &AppHandle, f: F) -> Result<R, String>
where
    F: FnOnce(&rusqlite::Connection) -> Result<R, String>,
{
    database::with_database(app_handle, |db| {
        let conn = db.conn();
        f(conn).map_err(PressInsertError::Internal)
    })
    .map_err(|e| e.to_string())
}
