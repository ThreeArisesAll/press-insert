use crate::database::media_store;
use crate::error::PressInsertError;
use crate::screenshot::{self, CapturePageScreenshotInput};
use tauri::AppHandle;

/// Captures a screenshot of the given URL and persists it directly as a
/// thumbnail on the backend, returning the saved file path.
///
/// PNG bytes never cross the IPC boundary, avoiding the 6-8x JSON payload
/// bloat of `Vec<u8>` serialized as `number[]`.
#[tauri::command]
pub async fn capture_and_save_url_thumbnail(
    app_handle: AppHandle,
    input: CapturePageScreenshotInput,
) -> Result<String, PressInsertError> {
    let screenshot = screenshot::capture_page_screenshot(app_handle.clone(), input).await?;

    let thumbnail_path = crate::database::blocking::run_storage_task(move || {
        media_store::compress_and_save_thumbnail_bytes(&app_handle, &screenshot.png_bytes)
    })
    .await?;

    Ok(thumbnail_path)
}
