//! Clipboard content persistence -- writing content to disk and database.
//!
//! Responsible for:
//! - Saving clipboard entries to the clipboard-history library in the database.
//! - Writing binary files to the clipboard_media_files directory.
//! - Generating unique filenames for each clipboard item.
//! - Looking up or creating the clipboard library entry.

use std::{fs, path::Path};

use tauri::{AppHandle, Emitter, Runtime};

use sha2::{Digest, Sha256};

use crate::clipboard::content::{ClipboardContent, CLIPBOARD_MEDIA_FILES_DIR};
use crate::ErrorContext;

pub fn build_clipboard_filename(extension: &str) -> String {
    use std::sync::atomic::{AtomicUsize, Ordering};

    thread_local! {
        static COUNTER: AtomicUsize = const { AtomicUsize::new(0) };
    }

    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let seq = COUNTER.with(|c| c.fetch_add(1, Ordering::Relaxed));
    format!("clipboard_media_{}_{}.{}", millis, seq, extension)
}

/// Persist clipboard content to disk and database.
///
/// 1. Gets or creates the clipboard-history library ID.
/// 2. For binary content writes the file to the appropriate media sub-directory.
/// 3. Inserts a content row into the database.
/// 4. Enforces the per-library item limit with cleanup.
/// 5. Emits a "clipboard://new" event on success.
pub fn save_content_static<R: Runtime>(
    app_handle: &AppHandle<R>,
    content: ClipboardContent,
    app_data_dir: &Path,
) -> Result<(), String> {
    let saved_library_id = match content {
        ClipboardContent::Text(ref text) => {
            crate::services::create_clipboard_text_content(app_handle, app_data_dir, text)?
        }
        ClipboardContent::Url(ref url) => {
            crate::services::create_clipboard_url_content(app_handle, app_data_dir, url)?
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
                app_data_dir,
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
                app_data_dir,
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
/// matches — the user re-copied the same content. Existing binary records
/// are moved without writing another file; missing records are saved again.
/// Text/Url/FilePath use the existing create-or-move service.
pub fn move_content_to_top<R: Runtime>(
    app_handle: &AppHandle<R>,
    content: &ClipboardContent,
    app_data_dir: &Path,
) -> Result<(), String> {
    match content {
        ClipboardContent::Text(ref text) => {
            crate::services::create_clipboard_text_content(app_handle, app_data_dir, text)?;
        }
        ClipboardContent::Url(ref url) => {
            crate::services::create_clipboard_url_content(app_handle, app_data_dir, url)?;
        }
        ClipboardContent::FilePath(ref file_path) => {
            crate::services::create_clipboard_file_content(
                app_handle,
                app_data_dir,
                file_path,
                None,
            )?;
        }
        ClipboardContent::BinaryFile { ref data, .. } => {
            let fingerprint = format!("{:x}", Sha256::digest(data));
            if !crate::services::move_clipboard_file_content_to_top(app_handle, &fingerprint)? {
                return save_content_static(app_handle, content.clone(), app_data_dir);
            }
        }
    }

    let _ = app_handle.emit(crate::events::CLIPBOARD_NEW, ());
    Ok(())
}

#[cfg(all(test, feature = "tauri-test"))]
mod regression_tests {
    use super::*;
    use crate::database::{self, DatabaseState};
    use tauri::Manager;

    fn app() -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_app();
        app.manage(DatabaseState::in_memory().unwrap());
        app
    }

    #[test]
    fn recopied_binary_after_delete_is_saved_again() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("clipboard.png");
        let bytes = b"isolated-binary-image-fixture";
        fs::write(&path, bytes).unwrap();
        let fingerprint = format!("{:x}", Sha256::digest(bytes));
        let app = app();
        crate::services::create_clipboard_file_content(
            app.handle(),
            temp.path(),
            path.to_str().unwrap(),
            Some(&fingerprint),
        )
        .unwrap();
        database::with_database(app.handle(), |db| {
            let id: i64 = db
                .conn
                .query_row("SELECT id FROM contents", [], |r| r.get(0))?;
            db.delete_content_with_file_cleanup(id, temp.path())?;
            Ok(())
        })
        .unwrap();
        // Production hash-match branch calls this service when same bytes are copied again.
        assert!(
            !crate::services::move_clipboard_file_content_to_top(app.handle(), &fingerprint)
                .unwrap()
        );
        let content = crate::clipboard::content::ClipboardContent::BinaryFile {
            data: bytes.to_vec(),
            extension: "png".into(),
        };
        let outcome =
            crate::clipboard::persistence::move_content_to_top(app.handle(), &content, temp.path());
        let (count, saved_path): (i64, String) = database::with_database(app.handle(), |db| {
            Ok(db
                .conn
                .query_row("SELECT COUNT(*), file_path FROM contents", [], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?)
        })
        .unwrap();
        eprintln!("recopy_service={outcome:?}; history_count_after_recopy={count}");
        outcome.unwrap();
        assert_eq!(count, 1);
        assert_eq!(fs::read(&saved_path).unwrap(), bytes);
        // Re-copying an existing image only moves the row, without writing a new file.
        crate::clipboard::persistence::move_content_to_top(app.handle(), &content, temp.path())
            .unwrap();
        let paths: Vec<String> = database::with_database(app.handle(), |db| {
            let mut stmt = db.conn.prepare("SELECT file_path FROM contents")?;
            let paths = stmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(paths)
        })
        .unwrap();
        assert_eq!(paths, vec![saved_path]);
        assert_eq!(
            fs::read_dir(
                temp.path()
                    .join(crate::clipboard::content::CLIPBOARD_MEDIA_FILES_DIR)
            )
            .unwrap()
            .count(),
            1
        );
    }

    #[test]
    fn binary_recopy_write_failure_propagates_and_can_retry() {
        let temp = tempfile::tempdir().unwrap();
        let blocked = temp.path().join("not-a-directory");
        fs::write(&blocked, b"occupied").unwrap();
        let app = app();
        let content = crate::clipboard::content::ClipboardContent::BinaryFile {
            data: b"isolated bytes".to_vec(),
            extension: "png".into(),
        };
        assert!(crate::clipboard::persistence::move_content_to_top(
            app.handle(),
            &content,
            &blocked
        )
        .is_err());
        let count: i64 = database::with_database(app.handle(), |db| {
            Ok(db
                .conn
                .query_row("SELECT COUNT(*) FROM contents", [], |r| r.get(0))?)
        })
        .unwrap();
        assert_eq!(count, 0);
        crate::clipboard::persistence::move_content_to_top(app.handle(), &content, temp.path())
            .unwrap();
        let count: i64 = database::with_database(app.handle(), |db| {
            Ok(db
                .conn
                .query_row("SELECT COUNT(*) FROM contents", [], |r| r.get(0))?)
        })
        .unwrap();
        assert_eq!(count, 1);
    }
}
