//! Clipboard content persistence -- writing content to disk and database.
//!
//! Responsible for:
//! - Saving clipboard entries to the clipboard-history library in the database.
//! - Writing media files (images, videos, audio) to platform-appropriate directories.
//! - Generating unique filenames for each clipboard item.
//! - Looking up or creating the clipboard library entry.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use tokio::sync::Semaphore;

use tauri::{AppHandle, Emitter, Manager};

use crate::clipboard::content::{
    ClipboardContent, CLIPBOARD_AUDIOS_DIR, CLIPBOARD_IMAGES_DIR, CLIPBOARD_LIBRARY_NAME,
    CLIPBOARD_LIBRARY_TYPE, CLIPBOARD_VIDEOS_DIR, CONTENT_TYPE_AUDIO, CONTENT_TYPE_IMAGE,
    CONTENT_TYPE_VIDEO,
};
use crate::database::{
    CreateContentInput, Database, SavePageThumbnailInput, UpdateContentThumbnailInput,
};
use crate::screenshot::{self, CapturePageScreenshotInput};

/// Maximum length of a single text entry. Uses the shared constant from database layer.
const MAX_TEXT_LENGTH: usize = crate::database::MAX_TEXT_LENGTH;

/// Atomic counter for generating unique clipboard filenames.
static CLIPBOARD_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Cached clipboard library ID to avoid iterating all libraries on every save.
static CLIPBOARD_LIBRARY_ID: OnceLock<i64> = OnceLock::new();

/// Semaphore limiting concurrent clipboard screenshot tasks to prevent
/// excessive webview instances when URLs are copied rapidly.
static SCREENSHOT_SEMAPHORE: OnceLock<Semaphore> = OnceLock::new();
const MAX_CONCURRENT_SCREENSHOTS: usize = 3;

fn get_screenshot_semaphore() -> &'static Semaphore {
    SCREENSHOT_SEMAPHORE.get_or_init(|| Semaphore::new(MAX_CONCURRENT_SCREENSHOTS))
}

/// Generate a unique filename for a clipboard item with the given extension.
pub fn build_clipboard_filename(extension: &str) -> String {
    let timestamp = chrono::Utc::now().timestamp_millis();
    let suffix = CLIPBOARD_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("clipboard_{}_{}.{}", timestamp, suffix, extension)
}

/// Ensure that a media directory exists under app_data, creating it if necessary.
pub fn ensure_media_dir(app_data_dir: &Path, sub_dir: &str) -> Result<PathBuf, String> {
    let dir = app_data_dir.join(sub_dir);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create media directory {}: {}", sub_dir, e))?;
    Ok(dir)
}

/// Helper to get clipboard library ID.
///
/// Uses a cached OnceLock for fast path, falling back to iterating all
/// libraries and creating the clipboard library if it does not exist.
fn get_clipboard_library_id(db: &Database) -> Result<i64, String> {
    // Fast path: return cached ID
    if let Some(&id) = CLIPBOARD_LIBRARY_ID.get() {
        return Ok(id);
    }

    let libraries = db
        .get_libraries()
        .map_err(|e| format!("Failed to get libraries: {}", e))?;

    if let Some(lib) = libraries
        .iter()
        .find(|l| l.library_type == CLIPBOARD_LIBRARY_TYPE)
    {
        let _ = CLIPBOARD_LIBRARY_ID.set(lib.id);
        return Ok(lib.id);
    }

    // Create if does not exist
    let input = crate::database::CreateLibraryInput {
        name: CLIPBOARD_LIBRARY_NAME.to_string(),
        library_type: CLIPBOARD_LIBRARY_TYPE.to_string(),
    };

    let library = db
        .create_library(input)
        .map_err(|e| format!("Failed to create clipboard library: {}", e))?;

    db.update_library_position(crate::database::UpdateLibraryPositionInput {
        id: library.id,
        position: 0,
    })
    .map_err(|e| format!("Failed to update library position: {}", e))?;

    let _ = CLIPBOARD_LIBRARY_ID.set(library.id);
    Ok(library.id)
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
        .map_err(|e| format!("Failed to get app data directory: {}", e))?;
    let saved_library_id = crate::database::with_database(app_handle, |db| {
        let lib_id = get_clipboard_library_id(db)?;

        let (content_type, text_value, image_path, video_path, audio_path) = match content {
            ClipboardContent::Text(ref text) => {
                if text.trim().is_empty() {
                    return Ok(None);
                }
                let text = crate::database::truncate_at_char_boundary(text, MAX_TEXT_LENGTH);
                db.create_text_content_replacing_duplicates(lib_id, &text, &app_data_dir)
                    .map_err(|e| format!("Failed to save deduplicated clipboard text: {}", e))?;
                crate::database::enforce_library_item_limit_with_cleanup(
                    db,
                    lib_id,
                    &app_data_dir,
                )?;

                return Ok(Some(lib_id));
            }
            ClipboardContent::Url(ref url) => {
                let url = crate::database::truncate_at_char_boundary(url, MAX_TEXT_LENGTH);
                let _content = db
                    .create_url_content_replacing_duplicates(lib_id, &url, &app_data_dir)
                    .map_err(|e| format!("Failed to save deduplicated clipboard URL: {}", e))?;
                crate::database::enforce_library_item_limit_with_cleanup(
                    db,
                    lib_id,
                    &app_data_dir,
                )?;

                // Fire-and-forget: fetch page thumbnail in the background
                // with concurrency control to limit hidden webview instances.
                let app_handle = app_handle.clone();
                let url_string = url.to_string();
                let library_id = lib_id;
                tauri::async_runtime::spawn(async move {
                    if let Err(e) =
                        fetch_clipboard_url_thumbnail(app_handle, url_string, library_id).await
                    {
                        eprintln!("[Clipboard] Failed to fetch URL thumbnail: {}", e);
                    }
                });

                return Ok(Some(lib_id));
            }
            ClipboardContent::Image(ref data) => {
                let images_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_IMAGES_DIR)?;
                let filename = build_clipboard_filename("png");
                let file_path = images_dir.join(&filename);

                fs::write(&file_path, data).map_err(|e| format!("Failed to write image: {}", e))?;

                (
                    CONTENT_TYPE_IMAGE.to_string(),
                    None,
                    Some(file_path.to_string_lossy().to_string()),
                    None,
                    None,
                )
            }
            ClipboardContent::VideoFile {
                ref data,
                ref extension,
            } => {
                let videos_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_VIDEOS_DIR)?;
                let filename = build_clipboard_filename(extension);
                let file_path = videos_dir.join(&filename);

                fs::write(&file_path, data).map_err(|e| format!("Failed to write video: {}", e))?;

                (
                    CONTENT_TYPE_VIDEO.to_string(),
                    None,
                    None,
                    Some(file_path.to_string_lossy().to_string()),
                    None,
                )
            }
            ClipboardContent::AudioFile {
                ref data,
                ref extension,
            } => {
                let audios_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_AUDIOS_DIR)?;
                let filename = build_clipboard_filename(extension);
                let file_path = audios_dir.join(&filename);

                fs::write(&file_path, data).map_err(|e| format!("Failed to write audio: {}", e))?;

                (
                    CONTENT_TYPE_AUDIO.to_string(),
                    None,
                    None,
                    None,
                    Some(file_path.to_string_lossy().to_string()),
                )
            }
            ClipboardContent::AnimatedGif(ref data) => {
                let images_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_IMAGES_DIR)?;
                let filename = build_clipboard_filename("gif");
                let file_path = images_dir.join(&filename);

                fs::write(&file_path, data).map_err(|e| format!("Failed to write GIF: {}", e))?;

                (
                    CONTENT_TYPE_IMAGE.to_string(),
                    None,
                    Some(file_path.to_string_lossy().to_string()),
                    None,
                    None,
                )
            }
        };

        let input = CreateContentInput {
            library_id: lib_id,
            content_type,
            text_value,
            image_path,
            video_path,
            audio_path,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        };

        if db.create_content(input).is_ok() {
            crate::database::enforce_library_item_limit_with_cleanup(db, lib_id, &app_data_dir)?;
            Ok(Some(lib_id))
        } else {
            Ok(None)
        }
    })?;

    if let Some(_lib_id) = saved_library_id {
        let _ = app_handle.emit("clipboard://new", ());
    }

    Ok(())
}

/// Asynchronously fetch a page thumbnail for a URL content saved from clipboard.
///
/// Spawned as a fire-and-forget task after clipboard URL persistence to avoid
/// blocking the clipboard monitoring loop.
///
/// Re-queries the content_id from the database after acquiring the semaphore
/// to guard against the race where the content is replaced by a duplicate
/// paste while waiting for the semaphore or screenshot.
async fn fetch_clipboard_url_thumbnail(
    app_handle: tauri::AppHandle,
    url: String,
    library_id: i64,
) -> Result<(), String> {
    // Re-query the latest content_id for this URL/library pair. The original
    // content_id may be stale if create_url_content_replacing_duplicates
    // replaced the content while we were waiting for the semaphore.
    let content =
        crate::database::content_repository::find_url_content(&app_handle, library_id, &url)?
            .ok_or_else(|| format!("URL content not found for: {}", url))?;

    // Only hold the semaphore during the actual screenshot capture,
    // not during subsequent file I/O and database operations, to avoid
    // unnecessarily blocking other screenshot tasks.
    let screenshot = {
        let _permit = get_screenshot_semaphore().acquire().await;
        screenshot::capture_page_screenshot(
            app_handle.clone(),
            CapturePageScreenshotInput {
                url,
                width: None,
                height: None,
            },
        )
        .await?
    };

    let thumbnail_path = crate::database::save_page_thumbnail(
        app_handle.clone(),
        SavePageThumbnailInput {
            file_name: Some("clipboard_thumb.png".to_string()),
            bytes: screenshot.png_bytes,
        },
    )
    .await?;

    crate::database::update_content_thumbnail(
        app_handle,
        UpdateContentThumbnailInput {
            id: content.id,
            thumbnail_path: Some(thumbnail_path),
        },
    )
    .await?;

    Ok(())
}
