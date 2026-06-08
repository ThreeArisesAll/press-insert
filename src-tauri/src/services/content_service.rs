//! Content service — wraps `content_repository` calls for complex operations.
//!
//! Provides business-semantic functions for saving clipboard content to the
//! database. Used by `clipboard/` modules to avoid direct `with_database` calls.

use std::path::Path;
use tauri::AppHandle;

use crate::database;
use crate::database::{Content, CreateContentInput, LibraryType};

/// Name of the clipboard-history library.
const CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";

// ── Helpers ──────────────────────────────────────────────────────────────────

/// Get the clipboard library ID, creating the library if it does not exist.
///
/// This is a single `with_database` call that wraps both the lookup and the
/// optional create+position steps.
fn get_or_create_clipboard_library(
    db: &database::Database,
) -> Result<i64, String> {
    let libraries = db
        .get_libraries()
        .map_err(|e| format!("Failed to get libraries: {}", e))?;

    if let Some(lib) = libraries
        .iter()
        .find(|l| l.library_type.is_clipboard())
    {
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
        .map_err(|e| format!("Failed to create clipboard library: {}", e))?;

    db.update_library_position(database::UpdateLibraryPositionInput {
        id: library.id,
        position: 0,
    })
    .map_err(|e| format!("Failed to update library position: {}", e))?;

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
            .map_err(|e| format!("Failed to save deduplicated clipboard text: {}", e))?;
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)
            .map_err(|e| format!("Failed to enforce library item limit: {}", e))?;
        Ok(Some(lib_id))
    })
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
            .map_err(|e| format!("Failed to save deduplicated clipboard URL: {}", e))?;
        database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)
            .map_err(|e| format!("Failed to enforce library item limit: {}", e))?;
        Ok(Some(lib_id))
    })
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
            database::enforce_library_item_limit_with_cleanup(db, lib_id, app_data_dir)
                .map_err(|e| format!("Failed to enforce library item limit: {}", e))?;
            Ok(Some(lib_id))
        } else {
            Ok(None)
        }
    })
}

/// Expose the clipboard library lookup for callers that need `lib_id` before
/// constructing a `CreateContentInput`.
///
/// This is a convenience wrapper over the internal helper but called from
/// the clipboard module.
pub fn find_or_create_clipboard_library(app_handle: &AppHandle) -> Result<i64, String> {
    database::with_database_write(app_handle, |db| get_or_create_clipboard_library(db))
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
            .map_err(|e| format!("Failed to find URL content: {}", e))
    })
}
