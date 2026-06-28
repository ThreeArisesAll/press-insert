//! Clipboard content persistence -- writing content to disk and database.
//!
//! Responsible for:
//! - Saving clipboard entries to the clipboard-history library in the database.
//! - Writing binary files to the clipboard_files directory.
//! - Generating unique filenames for each clipboard item.
//! - Looking up or creating the clipboard library entry.

use std::fs;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Emitter, Manager};

use crate::clipboard::content::{ClipboardContent, CLIPBOARD_FILES_DIR};
use crate::database::{ContentType, CreateContentInput};
use crate::ErrorContext;

use std::sync::atomic::{AtomicU64, Ordering};

static FILENAME_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Generate a unique filename for a clipboard item with the given extension.
/// Combines nanosecond timestamps with a monotonic counter to guarantee uniqueness
/// even when sequential calls land in the same nanosecond.
pub fn build_clipboard_filename(extension: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let seq = FILENAME_COUNTER.fetch_add(1, Ordering::SeqCst);
    format!("clipboard_{}_{}.{}", nanos, seq, extension)
}

/// Ensure that a media directory exists under app_data, creating it if necessary.
pub fn ensure_media_dir(app_data_dir: &Path, sub_dir: &str) -> Result<PathBuf, String> {
    let dir = app_data_dir.join(sub_dir);
    fs::create_dir_all(&dir).context(format!("Failed to create media directory {}", sub_dir))?;
    Ok(dir)
}

/// Persist clipboard content to disk and database.
///
/// 1. Gets or creates the clipboard-history library ID.
/// 2. For binary content writes the file to the appropriate media sub-directory.
/// 3. Inserts a content row into the database.
/// 4. Enforces the per-library item limit with cleanup.
/// 5. Emits a "clipboard://new" event on success.
pub fn save_content_static(
    app_handle: &AppHandle,
    content: ClipboardContent,
) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;

    let saved_library_id = match content {
        ClipboardContent::Text(ref text) => {
            crate::services::create_clipboard_text_content(app_handle, &app_data_dir, text)?
        }
        ClipboardContent::Url(ref url) => {
            let url =
                crate::database::truncate_at_char_boundary(url, crate::database::MAX_TEXT_LENGTH);
            crate::services::create_clipboard_url_content(app_handle, &app_data_dir, &url)?
        }
        ClipboardContent::BinaryFile {
            ref data,
            ref extension,
        } => {
            let files_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_FILES_DIR)?;
            let filename = build_clipboard_filename(extension);
            let file_path = files_dir.join(&filename);

            fs::write(&file_path, data).context("Failed to write binary file")?;

            let lib_id = crate::services::find_or_create_clipboard_library(app_handle)?;
            crate::services::create_content_with_limit(
                app_handle,
                &app_data_dir,
                CreateContentInput {
                    library_id: lib_id,
                    content_type: ContentType::File.to_string(),
                    text_value: None,
                    file_path: Some(file_path.to_string_lossy().to_string()),
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                },
            )?
        }
    };

    if let Some(_lib_id) = saved_library_id {
        let _ = app_handle.emit(crate::events::CLIPBOARD_NEW, ());
    }

    Ok(())
}
