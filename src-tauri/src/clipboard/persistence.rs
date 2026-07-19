//! Clipboard content persistence -- writing content to disk and database.
//!
//! Responsible for:
//! - Saving clipboard entries to the clipboard-history library in the database.
//! - Writing binary files to the clipboard_media_files directory.
//! - Generating unique filenames for each clipboard item.
//! - Looking up or creating the clipboard library entry.

use std::fs;

use tauri::{AppHandle, Emitter, Manager};

use sha2::{Digest, Sha256};

use crate::clipboard::content::{ClipboardContent, CLIPBOARD_MEDIA_FILES_DIR};
use crate::ErrorContext;

/// Generate a unique filename for a clipboard item with the given extension.
/// Uses millisecond timestamp with a thread-local counter for uniqueness.
pub fn build_clipboard_filename(extension: &str) -> String {
    use std::sync::atomic::{AtomicUsize, Ordering};

    thread_local! {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
    }

    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let seq = COUNTER.with(|c| c.fetch_add(1, Ordering::Relaxed));
    format!("clipboard_{}_{}.{}", millis, seq, extension)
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
            crate::services::create_clipboard_url_content(app_handle, &app_data_dir, url)?
        }
        ClipboardContent::FilePath(ref file_path) => {
            // Compute content fingerprint (sha256 of file bytes) so that
            // find-lost-files can recover FilePath clipboard content too.
            // Read failure → None: falls back to file_path dedup (existing
            // behavior) and is simply not recoverable by fingerprint.
            let fingerprint = fs::read(file_path)
                .ok()
                .map(|bytes| format!("{:x}", Sha256::digest(&bytes)));
            crate::services::create_clipboard_file_content(
                app_handle,
                &app_data_dir,
                file_path,
                fingerprint.as_deref(),
            )?
        }
        // ponytail: raw clipboard bytes (screenshots, DIB, TIFF) have no
        // file path — must be materialized to disk to be referenceable.
        ClipboardContent::BinaryFile {
            ref data,
            ref extension,
        } => {
            let files_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR);
            fs::create_dir_all(&files_dir).context(format!(
                "Failed to create media directory {}",
                CLIPBOARD_MEDIA_FILES_DIR
            ))?;
            let filename = build_clipboard_filename(extension);
            let file_path = files_dir.join(&filename);

            fs::write(&file_path, data).context("Failed to write binary file")?;

            // ponytail: BinaryFile gets a unique filename each write, so file_path
            // dedup never matches. Content fingerprint (sha256 of raw bytes) provides
            // a stable dedup key — identical images are detected even after restart
            // when the in-memory hash cache is lost.
            let fingerprint = format!("{:x}", Sha256::digest(data));

            crate::services::create_clipboard_file_content(
                app_handle,
                &app_data_dir,
                &file_path.to_string_lossy(),
                Some(&fingerprint),
            )?
        }
    };

    if saved_library_id.is_some() {
        let _ = app_handle.emit(crate::events::CLIPBOARD_NEW, ());
    }

    Ok(())
}

/// Move an existing clipboard content record to the top of the library.
///
/// Called when the clipboard change count changed but the content hash
/// matches — the user re-copied the same content. Does NOT write files
/// or create new records (Text/Url/FilePath delegate to the existing
/// `create_*_content_replacing_duplicates` which will find the existing
/// record and move it to top; BinaryFile uses fingerprint-only lookup
/// to avoid writing a duplicate file).
pub fn move_content_to_top(
    app_handle: &AppHandle,
    content: &ClipboardContent,
) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;

    match content {
        ClipboardContent::Text(ref text) => {
            crate::services::create_clipboard_text_content(app_handle, &app_data_dir, text)?;
        }
        ClipboardContent::Url(ref url) => {
            crate::services::create_clipboard_url_content(app_handle, &app_data_dir, url)?;
        }
        ClipboardContent::FilePath(ref file_path) => {
            crate::services::create_clipboard_file_content(
                app_handle,
                &app_data_dir,
                file_path,
                None,
            )?;
        }
        ClipboardContent::BinaryFile { ref data, .. } => {
            let fingerprint = format!("{:x}", Sha256::digest(data));
            crate::services::move_clipboard_file_content_to_top(app_handle, &fingerprint)?;
        }
    }

    let _ = app_handle.emit(crate::events::CLIPBOARD_NEW, ());
    Ok(())
}
