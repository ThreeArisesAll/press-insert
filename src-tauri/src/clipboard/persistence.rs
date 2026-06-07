//! Clipboard content persistence -- writing content to disk and database.
//!
//! Responsible for:
//! - Saving clipboard entries to the clipboard-history library in the database.
//! - Writing media files (images, videos, audio) to platform-appropriate directories.
//! - Generating unique filenames for each clipboard item.
//! - Looking up or creating the clipboard library entry.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tokio::sync::Semaphore;

use tauri::{AppHandle, Emitter, Manager};

/// Maximum concurrent clipboard URL thumbnail screenshots.
/// Prevents excessive webview instances when URLs are copied rapidly.
const MAX_CONCURRENT_SCREENSHOTS: usize = 3;

fn get_screenshot_semaphore() -> &'static Semaphore {
    static SCREENSHOT_SEMAPHORE: OnceLock<Semaphore> = OnceLock::new();
    SCREENSHOT_SEMAPHORE.get_or_init(|| Semaphore::new(MAX_CONCURRENT_SCREENSHOTS))
}

use crate::clipboard::content::{
    ClipboardContent, CLIPBOARD_AUDIOS_DIR, CLIPBOARD_IMAGES_DIR, CLIPBOARD_VIDEOS_DIR,
};
use crate::database::{ContentType, CreateContentInput, SavePageThumbnailInput, UpdateContentThumbnailInput};
use crate::screenshot::{self, CapturePageScreenshotInput};
use crate::ErrorContext;

/// Generate a unique filename for a clipboard item with the given extension.
/// Uses nanosecond-precision timestamps for uniqueness instead of a global counter.
pub fn build_clipboard_filename(extension: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("clipboard_{}.{}", nanos, extension)
}

/// Ensure that a media directory exists under app_data, creating it if necessary.
pub fn ensure_media_dir(app_data_dir: &Path, sub_dir: &str) -> Result<PathBuf, String> {
    let dir = app_data_dir.join(sub_dir);
    fs::create_dir_all(&dir)
        .context(format!("Failed to create media directory {}", sub_dir))?;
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
            let url = crate::database::truncate_at_char_boundary(url, crate::database::MAX_TEXT_LENGTH);
            let lib_id =
                crate::services::create_clipboard_url_content(app_handle, &app_data_dir, &url)?;

            // Fire-and-forget: fetch page thumbnail in the background
            // with concurrency control to limit hidden webview instances.
            if let Some(library_id) = lib_id {
                let app_handle = app_handle.clone();
                let url_string = url.to_string();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) =
                        fetch_clipboard_url_thumbnail(app_handle, url_string, library_id).await
                    {
                        eprintln!("[Clipboard] Failed to fetch URL thumbnail: {}", e);
                    }
                });
            }

            lib_id
        }
        ClipboardContent::Image(ref data) => {
            let images_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_IMAGES_DIR)?;
            let filename = build_clipboard_filename("png");
            let file_path = images_dir.join(&filename);

            fs::write(&file_path, data).context("Failed to write image")?;

            let lib_id = crate::services::find_or_create_clipboard_library(app_handle)?;
            crate::services::create_content_with_limit(
                app_handle,
                &app_data_dir,
                CreateContentInput {
                    library_id: lib_id,
                    content_type: ContentType::Image.to_string(),
                    text_value: None,
                    image_path: Some(file_path.to_string_lossy().to_string()),
                    video_path: None,
                    audio_path: None,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                    file_path: None,
                },
            )?
        }
        ClipboardContent::VideoFile {
            ref data,
            ref extension,
        } => {
            let videos_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_VIDEOS_DIR)?;
            let filename = build_clipboard_filename(extension);
            let file_path = videos_dir.join(&filename);

            fs::write(&file_path, data).context("Failed to write video")?;

            let lib_id = crate::services::find_or_create_clipboard_library(app_handle)?;
            crate::services::create_content_with_limit(
                app_handle,
                &app_data_dir,
                CreateContentInput {
                    library_id: lib_id,
                    content_type: ContentType::Video.to_string(),
                    text_value: None,
                    image_path: None,
                    video_path: Some(file_path.to_string_lossy().to_string()),
                    audio_path: None,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                    file_path: None,
                },
            )?
        }
        ClipboardContent::AudioFile {
            ref data,
            ref extension,
        } => {
            let audios_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_AUDIOS_DIR)?;
            let filename = build_clipboard_filename(extension);
            let file_path = audios_dir.join(&filename);

            fs::write(&file_path, data).context("Failed to write audio")?;

            let lib_id = crate::services::find_or_create_clipboard_library(app_handle)?;
            crate::services::create_content_with_limit(
                app_handle,
                &app_data_dir,
                CreateContentInput {
                    library_id: lib_id,
                    content_type: ContentType::Audio.to_string(),
                    text_value: None,
                    image_path: None,
                    video_path: None,
                    audio_path: Some(file_path.to_string_lossy().to_string()),
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                    file_path: None,
                },
            )?
        }
        ClipboardContent::AnimatedGif(ref data) => {
            let images_dir = ensure_media_dir(&app_data_dir, CLIPBOARD_IMAGES_DIR)?;
            let filename = build_clipboard_filename("gif");
            let file_path = images_dir.join(&filename);

            fs::write(&file_path, data).context("Failed to write GIF")?;

            let lib_id = crate::services::find_or_create_clipboard_library(app_handle)?;
            crate::services::create_content_with_limit(
                app_handle,
                &app_data_dir,
                CreateContentInput {
                    library_id: lib_id,
                    content_type: ContentType::Image.to_string(),
                    text_value: None,
                    image_path: Some(file_path.to_string_lossy().to_string()),
                    video_path: None,
                    audio_path: None,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                    file_path: None,
                },
            )?
        }
    };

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
        crate::services::find_url_content(&app_handle, library_id, &url)?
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
