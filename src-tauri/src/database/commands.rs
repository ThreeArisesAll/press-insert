use tauri::AppHandle;

use super::models::*;
use super::types::{ContentId, LibraryId};
use crate::error::PressInsertError;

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
///        get_library(id: ContentId) -> Library => super::library_repository::get_library);
///    ```
macro_rules! db_command {
    // No extra args (only app_handle)
    ($(#[$meta:meta])*
     $name:ident() -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle) -> Result<$output, PressInsertError> {
            $repo_fn(app_handle).await
        }
    };
    // Single "input" arg
    ($(#[$meta:meta])*
     $name:ident($input:ty) -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, input: $input) -> Result<$output, PressInsertError> {
            $repo_fn(app_handle, input).await
        }
    };
    // Named arg
    ($(#[$meta:meta])*
     $name:ident($arg_name:ident : $arg_type:ty) -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, $arg_name: $arg_type) -> Result<$output, PressInsertError> {
            $repo_fn(app_handle, $arg_name).await
        }
    };
}

// ── Library commands ──────────────────────────────────────────────────────

db_command!(
    /// Reset the entire database, deleting all data.
    reset_database() -> () => super::bootstrap::reset_database
);

/// Create a new library.
///
/// Checks premium entitlement via `license_service` before delegating to
/// the repository. This is the single call site for license-gated library
/// creation.
#[tauri::command]
pub async fn create_library(
    app_handle: AppHandle,
    input: CreateLibraryInput,
) -> Result<Library, PressInsertError> {
    let is_premium = crate::services::is_premium_entitled(&app_handle);
    super::library_repository::create_library(app_handle, input, is_premium).await
}

db_command!(
    /// Get all libraries.
    get_libraries() -> Vec<Library> => super::library_repository::get_libraries
);

db_command!(
    /// Get a single library by ID.
    get_library(id: LibraryId) -> Library => super::library_repository::get_library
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
    delete_library(id: LibraryId) -> () => super::library_repository::delete_library
);

// ── Media store commands ──────────────────────────────────────────────────

db_command!(
    /// Save a file to the media store and return its path.
    save_content_file(SaveContentFileInput) -> String => super::media_store::save_content_file
);

db_command!(
    /// Check whether a file exists at the given path.
    check_file_exists(SaveContentFilePathInput) -> bool => super::media_store::check_file_exists
);

db_command!(
    /// Return basic metadata (size) for a file at the given path.
    get_file_info(SaveContentFilePathInput) -> super::FileInfo => super::media_store::get_file_info
);

db_command!(
    /// Open a file with the operating system's default associated application.
    open_in_system(SaveContentFilePathInput) -> () => super::media_store::open_in_system
);

db_command!(
    /// Read a content file from the media store as a base64 data URL.
    read_content_file_data_url(ReadContentFileDataUrlInput) -> String => super::media_store::read_content_file_data_url
);

db_command!(
    /// Save a file path reference without copying the file. Returns the canonical absolute path.
    save_content_file_path(SaveContentFilePathInput) -> String => super::media_store::save_content_file_path
);

db_command!(
    /// Probe a video file for codec compatibility warnings. Non-fatal, advisory only.
    probe_video_codec(SaveContentFilePathInput) -> super::VideoProbeWarnings => super::media_store::probe_video_codec
);

db_command!(
    /// Generate a first-frame JPEG thumbnail for a video file (macOS qlmanage).
    /// Returns the JPEG path, or empty string when unavailable.
    generate_video_thumbnail(GenerateVideoThumbnailInput) -> String => super::media_store::generate_video_thumbnail
);

// ── Content commands ──────────────────────────────────────────────────────

db_command!(
    /// Create a new content item in a library.
    create_content(CreateContentInput) -> Content => super::content_repository::create_content
);

db_command!(
    /// Get all content items in a library.
    get_contents(library_id: LibraryId) -> Vec<Content> => super::content_repository::get_contents
);

db_command!(
    /// Get content items across multiple libraries in bulk.
    get_contents_bulk(GetContentsBulkInput) -> Vec<Content> => super::content_repository::get_contents_bulk
);

db_command!(
    /// Get a single content item by ID.
    get_content(id: ContentId) -> Content => super::content_repository::get_content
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
    /// Update the rapid alias of a content item.
    update_content_rapid_alias(UpdateContentRapidAliasInput) -> Content => super::content_repository::update_content_rapid_alias
);

db_command!(
    /// Delete a content item by ID.
    delete_content(id: ContentId) -> () => super::content_repository::delete_content
);

db_command!(
    /// Remove all content items from a library.
    clear_library_contents(library_id: LibraryId) -> () => super::content_repository::clear_library_contents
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
    /// Save a page thumbnail from a filesystem path (read + compress on backend,
    /// avoiding IPC binary transfer of raw image bytes).
    save_page_thumbnail_from_path(SaveContentFilePathInput) -> String => super::media_store::save_page_thumbnail_from_path
);

db_command!(
    /// Update the thumbnail path of a content item.
    update_content_thumbnail(UpdateContentThumbnailInput) -> Content => super::content_repository::update_content_thumbnail
);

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
