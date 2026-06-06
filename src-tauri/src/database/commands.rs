use tauri::AppHandle;

use super::content_type::ContentType;
use super::models::*;

#[tauri::command]
pub async fn reset_database(app_handle: AppHandle) -> Result<(), String> {
    super::bootstrap::reset_database(app_handle).await
}

#[tauri::command]
pub async fn create_library(
    app_handle: AppHandle,
    input: CreateLibraryInput,
) -> Result<Library, String> {
    super::library_repository::create_library(app_handle, input).await
}

#[tauri::command]
pub async fn get_libraries(app_handle: AppHandle) -> Result<Vec<Library>, String> {
    super::library_repository::get_libraries(app_handle).await
}

#[tauri::command]
pub async fn get_library(app_handle: AppHandle, id: i64) -> Result<Library, String> {
    super::library_repository::get_library(app_handle, id).await
}

#[tauri::command]
pub async fn update_library(
    app_handle: AppHandle,
    input: UpdateLibraryInput,
) -> Result<Library, String> {
    super::library_repository::update_library(app_handle, input).await
}

#[tauri::command]
pub async fn update_library_position(
    app_handle: AppHandle,
    input: UpdateLibraryPositionInput,
) -> Result<(), String> {
    super::library_repository::update_library_position(app_handle, input).await
}

#[tauri::command]
pub async fn delete_library(app_handle: AppHandle, id: i64) -> Result<(), String> {
    super::library_repository::delete_library(app_handle, id).await
}

#[tauri::command]
pub async fn save_content_image(
    app_handle: AppHandle,
    input: SaveContentImageInput,
) -> Result<String, String> {
    super::media_store::save_content_image(app_handle, input).await
}

#[tauri::command]
pub async fn save_content_video(
    app_handle: AppHandle,
    input: SaveContentVideoInput,
) -> Result<String, String> {
    super::media_store::save_content_video(app_handle, input).await
}

#[tauri::command]
pub async fn save_content_audio(
    app_handle: AppHandle,
    input: SaveContentAudioInput,
) -> Result<String, String> {
    super::media_store::save_content_audio(app_handle, input).await
}

#[tauri::command]
pub async fn read_content_image_data_url(
    app_handle: AppHandle,
    input: ReadContentImageDataUrlInput,
) -> Result<String, String> {
    super::media_store::read_content_image_data_url(app_handle, input).await
}

#[tauri::command]
pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, String> {
    super::content_repository::create_content(app_handle, input).await
}

#[tauri::command]
pub async fn get_contents(app_handle: AppHandle, library_id: i64) -> Result<Vec<Content>, String> {
    super::content_repository::get_contents(app_handle, library_id).await
}

#[tauri::command]
pub async fn get_contents_bulk(
    app_handle: AppHandle,
    input: GetContentsBulkInput,
) -> Result<Vec<Content>, String> {
    super::content_repository::get_contents_bulk(app_handle, input).await
}

#[tauri::command]
pub async fn get_content(app_handle: AppHandle, id: i64) -> Result<Content, String> {
    super::content_repository::get_content(app_handle, id).await
}

#[tauri::command]
pub async fn update_content(
    app_handle: AppHandle,
    input: UpdateContentInput,
) -> Result<Content, String> {
    super::content_repository::update_content(app_handle, input).await
}

#[tauri::command]
pub async fn set_content_tags(
    app_handle: AppHandle,
    input: UpdateContentTagsInput,
) -> Result<SetContentTagsResult, String> {
    super::content_repository::set_content_tags(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), String> {
    super::content_repository::update_content_position(app_handle, input).await
}

#[tauri::command]
pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), String> {
    super::content_repository::update_contents_positions(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, String> {
    super::content_repository::update_content_starred(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String> {
    super::content_repository::update_content_rapid_id(app_handle, input).await
}

#[tauri::command]
pub async fn delete_content(app_handle: AppHandle, id: i64) -> Result<(), String> {
    super::content_repository::delete_content(app_handle, id).await
}

#[tauri::command]
pub async fn clear_library_contents(app_handle: AppHandle, library_id: i64) -> Result<(), String> {
    super::content_repository::clear_library_contents(app_handle, library_id).await
}

#[tauri::command]
pub async fn move_content_to_library(
    app_handle: AppHandle,
    input: MoveContentInput,
) -> Result<Content, String> {
    super::content_repository::move_content_to_library(app_handle, input).await
}

#[tauri::command]
pub async fn replace_content_media(
    app_handle: AppHandle,
    input: ReplaceContentMediaInput,
) -> Result<String, String> {
    super::content_repository::replace_content_media(app_handle, input).await
}

#[tauri::command]
pub async fn save_page_thumbnail(
    app_handle: AppHandle,
    input: SavePageThumbnailInput,
) -> Result<String, String> {
    super::media_store::save_page_thumbnail(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_thumbnail(
    app_handle: AppHandle,
    input: UpdateContentThumbnailInput,
) -> Result<Content, String> {
    super::content_repository::update_content_thumbnail(app_handle, input).await
}

/// Re-captures a screenshot for a URL content and updates its thumbnail.
/// Used by the "refresh thumbnail" action in the content list. Returns the
/// updated Content so the frontend can sync the store in one round-trip.
#[tauri::command]
pub async fn refresh_url_thumbnail(
    app_handle: AppHandle,
    content_id: i64,
) -> Result<Content, String> {
    let content = super::content_repository::get_content(app_handle.clone(), content_id).await?;
    if content.content_type != ContentType::Url {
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

    let thumbnail_path = super::media_store::save_page_thumbnail(
        app_handle.clone(),
        SavePageThumbnailInput {
            file_name: Some(format!("url_thumb_{}.png", content_id)),
            bytes: screenshot.png_bytes,
        },
    )
    .await?;

    super::content_repository::update_content_thumbnail(
        app_handle,
        UpdateContentThumbnailInput {
            id: content_id,
            thumbnail_path: Some(thumbnail_path),
        },
    )
    .await
}

#[tauri::command]
pub async fn get_setting(app_handle: AppHandle, key: String) -> Result<Option<String>, String> {
    super::settings_repository::get_setting(app_handle, key).await
}

#[tauri::command]
pub async fn set_setting(app_handle: AppHandle, input: SetSettingInput) -> Result<(), String> {
    super::settings_repository::set_setting(app_handle, input).await
}
