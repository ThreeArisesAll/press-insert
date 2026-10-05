use super::blocking::run_storage_task;
use tauri::AppHandle;

use super::content_repository::{FindLostFilesInput, FindLostFilesResult};
use super::models::*;
use crate::error::PressInsertError;

/// Generates a `#[tauri::command]` that forwards `app_handle` (+ optional arg) to a repo fn.
macro_rules! db_command {
    // No extra args (only app_handle)
    ($(#[$meta:meta])*
     $name:ident() -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle) -> Result<$output, PressInsertError> {
            run_storage_task(move || $repo_fn(app_handle)).await
        }
    };
    // Single "input" arg
    ($(#[$meta:meta])*
     $name:ident($input:ty) -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, input: $input) -> Result<$output, PressInsertError> {
            run_storage_task(move || $repo_fn(app_handle, input)).await
        }
    };
    // Named arg
    ($(#[$meta:meta])*
     $name:ident($arg_name:ident : $arg_type:ty) -> $output:ty => $repo_fn:path) => {
        $(#[$meta])*
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, $arg_name: $arg_type) -> Result<$output, PressInsertError> {
            run_storage_task(move || $repo_fn(app_handle, $arg_name)).await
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
    run_storage_task(move || {
        let is_premium = crate::services::is_premium_entitled(&app_handle);
        super::library_repository::create_library(app_handle, input, is_premium)
    })
    .await
}

db_command!(
    /// Get all libraries.
    get_libraries() -> Vec<Library> => super::library_repository::get_libraries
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

/// Get all content items in a library.
#[tauri::command]
pub async fn get_contents(
    app_handle: AppHandle,
    library_id: LibraryId,
) -> Result<Vec<Content>, PressInsertError> {
    run_storage_task(move || {
        crate::database::with_database(&app_handle, |db| {
            let contents = db.get_contents(library_id)?;
            for content in &contents {
                crate::media_protocol::allow_content_media(&app_handle, content)?;
            }
            Ok(contents)
        })
    })
    .await
}

/// Get content items across multiple libraries in bulk.
#[tauri::command]
pub async fn get_contents_bulk(
    app_handle: AppHandle,
    input: GetContentsBulkInput,
) -> Result<Vec<Content>, PressInsertError> {
    run_storage_task(move || {
        crate::database::with_database(&app_handle, |db| {
            let contents = db.get_contents_bulk(&input.library_ids)?;
            for content in &contents {
                crate::media_protocol::allow_content_media(&app_handle, content)?;
            }
            Ok(contents)
        })
    })
    .await
}

/// Get a single content item by ID.
#[tauri::command]
pub async fn get_content(
    app_handle: AppHandle,
    id: ContentId,
) -> Result<Content, PressInsertError> {
    run_storage_task(move || {
        crate::database::with_database(&app_handle, |db| {
            let content = db.get_content(id)?;
            crate::media_protocol::allow_content_media(&app_handle, &content)?;
            Ok(content)
        })
    })
    .await
}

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
    /// Commit the complete content edit draft atomically.
    edit_content(EditContentInput) -> SetContentTagsResult => super::content_repository::edit_content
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
    /// Transfer one ordered content selection to a different library atomically.
    transfer_contents_to_library(TransferContentsInput) -> TransferContentsResult => super::content_repository::transfer_contents_to_library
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

db_command!(
    /// Scan directories to find files matching lost content records by fingerprint + extension.
    find_lost_files(FindLostFilesInput) -> FindLostFilesResult => super::content_repository::find_lost_files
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
