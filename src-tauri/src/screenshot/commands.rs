use crate::database::content_repository;
use crate::database::media_store;
use crate::database::{self, ContentId, Content};
use crate::database::{SavePageThumbnailInput, UpdateContentThumbnailInput};
use tauri::AppHandle;

/// Re-captures a screenshot for a URL content and updates its thumbnail.
/// Used by the "refresh thumbnail" action in the content list. Returns the
/// updated Content so the frontend can sync the store in one round-trip.
#[tauri::command]
pub async fn refresh_url_thumbnail(
    app_handle: AppHandle,
    content_id: ContentId,
) -> Result<Content, String> {
    let content = content_repository::get_content(app_handle.clone(), content_id)
        .await
        .map_err(|e| e.to_string())?;
    if content.content_type != database::ContentType::Url {
        return Err("Refresh thumbnail is only supported for URL content".to_string());
    }
    let url = content
        .url_value
        .clone()
        .ok_or_else(|| "URL content has no url_value".to_string())?;

    let screenshot = crate::screenshot::capture_page_screenshot(
        app_handle.clone(),
        crate::screenshot::CapturePageScreenshotInput {
            url,
            width: None,
            height: None,
        },
    )
    .await?;

    let thumbnail_path = media_store::save_page_thumbnail(
        app_handle.clone(),
        SavePageThumbnailInput {
            file_name: Some(format!("url_thumb_{}.png", content_id)),
            bytes: screenshot.png_bytes,
        },
    )
    .await
    .map_err(|e| e.to_string())?;

    content_repository::update_content_thumbnail(
        app_handle,
        UpdateContentThumbnailInput {
            id: content_id,
            thumbnail_path: Some(thumbnail_path),
        },
    )
    .await
    .map_err(|e| e.to_string())
}
