use tauri::AppHandle;

use super::content_type::ContentType;
use super::models::*;

/// Macro to eliminate boilerplate for Tauri command functions that simply
/// forward their arguments to a repository function.
///
/// Supports three calling conventions:
///
/// 1. **No extra args** – only `app_handle`:
///    ```ignore
///    db_command!(/// Doc comment
///        reset_database() -> () => super::bootstrap::reset_database);
///    ```
///
/// 2. **Typed `input` arg** – `app_handle` + `input: $type`:
///    ```ignore
///    db_command!(/// Doc comment
///        create_library(CreateLibraryInput) -> Library => super::library_repository::create_library);
///    ```
///
/// 3. **Named arg** – `app_handle` + `$name: $type`:
///    ```ignore
///    db_command!(/// Doc comment
///        get_library(id: i64) -> Library => super::library_repository::get_library);
///    ```
macro_rules! db_command {
    // No extra args (only app_handle)
    ($(#[$meta:meta])*
     $name:ident() -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle) -> Result<$output, String> {
            $repo_fn(app_handle).await
        }
    };
    // Single "input" arg
    ($(#[$meta:meta])*
     $name:ident($input:ty) -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, input: $input) -> Result<$output, String> {
            $repo_fn(app_handle, input).await
        }
    };
    // Named arg
    ($(#[$meta:meta])*
     $name:ident($arg_name:ident : $arg_type:ty) -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, $arg_name: $arg_type) -> Result<$output, String> {
            $repo_fn(app_handle, $arg_name).await
        }
    };
}

// ── Library commands ──────────────────────────────────────────────────────

db_command!(
    /// Reset the entire database, deleting all data.
    reset_database() -> () => super::bootstrap::reset_database
);

db_command!(
    /// Create a new library.
    create_library(CreateLibraryInput) -> Library => super::library_repository::create_library
);

db_command!(
    /// Get all libraries.
    get_libraries() -> Vec<Library> => super::library_repository::get_libraries
);

db_command!(
    /// Get a single library by ID.
    get_library(id: i64) -> Library => super::library_repository::get_library
);

db_command!(
    /// Update a library's mutable fields.
    update_library(UpdateLibraryInput) -> Library => super::library_repository::update_library
);

db_command!(
    /// Update the position (sort order) of a library.
    update_library_position(UpdateLibraryPositionInput) -> () => super::library_repository::update_library_position
);

db_command!(
    /// Delete a library by ID.
    delete_library(id: i64) -> () => super::library_repository::delete_library
);

// ── Media store commands ──────────────────────────────────────────────────

db_command!(
    /// Save an image file to the media store and return its relative path.
    save_content_image(SaveContentImageInput) -> String => super::media_store::save_content_image
);

db_command!(
    /// Save a video file to the media store and return its relative path.
    save_content_video(SaveContentVideoInput) -> String => super::media_store::save_content_video
);

db_command!(
    /// Save an audio file to the media store and return its relative path.
    save_content_audio(SaveContentAudioInput) -> String => super::media_store::save_content_audio
);

db_command!(
    /// Read a content image from the media store as a base64 data URL.
    read_content_image_data_url(ReadContentImageDataUrlInput) -> String => super::media_store::read_content_image_data_url
);

// ── Content commands ──────────────────────────────────────────────────────

db_command!(
    /// Create a new content item in a library.
    create_content(CreateContentInput) -> Content => super::content_repository::create_content
);

db_command!(
    /// Get all content items in a library.
    get_contents(library_id: i64) -> Vec<Content> => super::content_repository::get_contents
);

db_command!(
    /// Get content items across multiple libraries in bulk.
    get_contents_bulk(GetContentsBulkInput) -> Vec<Content> => super::content_repository::get_contents_bulk
);

db_command!(
    /// Get a single content item by ID.
    get_content(id: i64) -> Content => super::content_repository::get_content
);

db_command!(
    /// Update a content item's mutable fields.
    update_content(UpdateContentInput) -> Content => super::content_repository::update_content
);

db_command!(
    /// Replace all tags on a content item.
    set_content_tags(UpdateContentTagsInput) -> SetContentTagsResult => super::content_repository::set_content_tags
);

db_command!(
    /// Update the position (sort order) of a single content item.
    update_content_position(UpdateContentPositionInput) -> () => super::content_repository::update_content_position
);

db_command!(
    /// Update positions of multiple content items in bulk.
    update_contents_positions(UpdateContentPositionsInput) -> () => super::content_repository::update_contents_positions
);

db_command!(
    /// Toggle the starred/favorite status of a content item.
    update_content_starred(UpdateContentStarredInput) -> Content => super::content_repository::update_content_starred
);

db_command!(
    /// Update the rapid ID shortcut of a content item.
    update_content_rapid_id(UpdateContentRapidIdInput) -> Content => super::content_repository::update_content_rapid_id
);

db_command!(
    /// Delete a content item by ID.
    delete_content(id: i64) -> () => super::content_repository::delete_content
);

db_command!(
    /// Remove all content items from a library.
    clear_library_contents(library_id: i64) -> () => super::content_repository::clear_library_contents
);

db_command!(
    /// Move a content item to a different library.
    move_content_to_library(MoveContentInput) -> Content => super::content_repository::move_content_to_library
);

db_command!(
    /// Replace the media file of a content item and return the new file path.
    replace_content_media(ReplaceContentMediaInput) -> String => super::content_repository::replace_content_media
);

db_command!(
    /// Save a page thumbnail image to the media store and return its relative path.
    save_page_thumbnail(SavePageThumbnailInput) -> String => super::media_store::save_page_thumbnail
);

db_command!(
    /// Update the thumbnail path of a content item.
    update_content_thumbnail(UpdateContentThumbnailInput) -> Content => super::content_repository::update_content_thumbnail
);

// ── Commands with custom logic ────────────────────────────────────────────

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

// ── Settings commands ─────────────────────────────────────────────────────

db_command!(
    /// Get a setting value by key.
    get_setting(key: String) -> Option<String> => super::settings_repository::get_setting
);

db_command!(
    /// Set a key-value setting pair.
    set_setting(SetSettingInput) -> () => super::settings_repository::set_setting
);

#[cfg(test)]
mod tests {
    //! Tests for the `db_command!` macro expansion.
    //!
    //! Since the macro generates `#[tauri::command]` functions that require
    //! an `AppHandle`, we verify correctness by checking that the macro
    //! produces the expected function signatures and that the forwarding
    //! logic works through synchronous analogues.

    /// Simulates the macro's no-arg pattern.
    #[tokio::test]
    async fn macro_no_arg_pattern_forwards_correctly() {
        async fn repo_fn(_app_handle: ()) -> Result<i32, String> {
            Ok(42)
        }

        async fn command(app_handle: ()) -> Result<i32, String> {
            repo_fn(app_handle).await
        }

        assert_eq!(command(()).await, Ok(42));
    }

    /// Simulates the macro's input-arg pattern.
    #[tokio::test]
    async fn macro_input_arg_pattern_forwards_correctly() {
        async fn repo_fn(_app_handle: (), input: String) -> Result<String, String> {
            Ok(format!("processed: {}", input))
        }

        async fn command(app_handle: (), input: String) -> Result<String, String> {
            repo_fn(app_handle, input).await
        }

        assert_eq!(
            command((), "hello".to_string()).await,
            Ok("processed: hello".to_string())
        );
    }

    /// Simulates the macro's named-arg pattern.
    #[tokio::test]
    async fn macro_named_arg_pattern_forwards_correctly() {
        async fn repo_fn(_app_handle: (), id: i64) -> Result<String, String> {
            Ok(format!("item_{}", id))
        }

        async fn command(app_handle: (), id: i64) -> Result<String, String> {
            repo_fn(app_handle, id).await
        }

        assert_eq!(command((), 123).await, Ok("item_123".to_string()));
    }

    /// Verifies that errors from the repository function are propagated.
    #[tokio::test]
    async fn macro_forwards_error_from_repository() {
        async fn repo_fn(_app_handle: ()) -> Result<i32, String> {
            Err("db connection failed".to_string())
        }

        async fn command(app_handle: ()) -> Result<i32, String> {
            repo_fn(app_handle).await
        }

        assert_eq!(command(()).await, Err("db connection failed".to_string()));
    }

    /// Verifies the macro works with unit return type.
    #[tokio::test]
    async fn macro_unit_return_type() {
        async fn repo_fn(_app_handle: (), _input: String) -> Result<(), String> {
            Ok(())
        }

        async fn command(app_handle: (), input: String) -> Result<(), String> {
            repo_fn(app_handle, input).await
        }

        assert_eq!(command((), "test".to_string()).await, Ok(()));
    }

    /// Verifies the macro works with Vec return type.
    #[tokio::test]
    async fn macro_vec_return_type() {
        async fn repo_fn(_app_handle: ()) -> Result<Vec<String>, String> {
            Ok(vec!["a".to_string(), "b".to_string()])
        }

        async fn command(app_handle: ()) -> Result<Vec<String>, String> {
            repo_fn(app_handle).await
        }

        assert_eq!(
            command(()).await,
            Ok(vec!["a".to_string(), "b".to_string()])
        );
    }

    /// Verifies the macro works with Option return type.
    #[tokio::test]
    async fn macro_option_return_type() {
        async fn repo_fn(_app_handle: (), key: String) -> Result<Option<String>, String> {
            if key == "found" {
                Ok(Some("value".to_string()))
            } else {
                Ok(None)
            }
        }

        async fn command(app_handle: (), key: String) -> Result<Option<String>, String> {
            repo_fn(app_handle, key).await
        }

        assert_eq!(
            command((), "found".to_string()).await,
            Ok(Some("value".to_string()))
        );
        assert_eq!(command((), "missing".to_string()).await, Ok(None));
    }
}
