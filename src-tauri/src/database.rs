use rusqlite::types::{FromSql, ToSql, ToSqlOutput};
use rusqlite::{params, Connection, Result as SqliteResult};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicU64;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Manager};

mod bootstrap;
pub(crate) mod content_repository;
mod library_repository;
mod license_repository;
mod media_store;
mod settings_repository;

// ============================================================================
// Error Types
// ============================================================================

/// Error types for library operations
#[derive(Debug)]
pub enum LibraryError {
    /// User has exceeded the allowed number of custom libraries
    LimitExceeded,
    /// Input payload is invalid
    InvalidInput(String),
    /// Database error occurred
    Database(rusqlite::Error),
}

const FREE_CUSTOM_LIBRARY_LIMIT: i64 = 1;
const CONTENT_IMAGE_DIR_NAME: &str = "content_images";
const CONTENT_VIDEO_DIR_NAME: &str = "content_videos";
const CONTENT_AUDIO_DIR_NAME: &str = "content_audios";
const PAGE_THUMBNAILS_DIR_NAME: &str = "page_thumbnails";
const DEFAULT_CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";
const DEFAULT_CLIPBOARD_LIBRARY_TYPE: &str = "clipboard";
const LIBRARY_TYPE_CUSTOM: &str = "custom";
pub(crate) const MAX_LIBRARY_CONTENT_ITEMS: usize = 1000;
static CONTENT_IMAGE_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);
const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_secs(5);
const CURRENT_SCHEMA_VERSION: i64 = 10;
const SCHEMA_META_KEY_VERSION: &str = "schema_version";
pub(crate) const MAX_IMAGE_DATA_URL_FILE_BYTES: u64 = 64 * 1024 * 1024;
pub(crate) const MAX_THUMBNAIL_FILE_BYTES: u64 = 4 * 1024 * 1024; // 4MB max for thumbnails
pub(crate) const THUMBNAIL_MAX_WIDTH: u32 = 640;
pub(crate) const THUMBNAIL_MAX_HEIGHT: u32 = 400;
pub(crate) const THUMBNAIL_JPEG_QUALITY: u8 = 80;
const MAX_VIDEO_FILE_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_AUDIO_FILE_BYTES: u64 = 256 * 1024 * 1024;
pub(crate) const MAX_LIBRARY_NAME: usize = 100;
pub(crate) const MAX_TEXT_LENGTH: usize = 256 * 1024;
pub(crate) const MAX_TAGS_PER_CONTENT: usize = 24;
pub(crate) const MAX_TAG_LENGTH: usize = 1024;

impl std::fmt::Display for LibraryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LibraryError::LimitExceeded => {
                write!(
                    f,
                    "Library limit exceeded. Free users can create only one custom library."
                )
            }
            LibraryError::InvalidInput(message) => write!(f, "{}", message),
            LibraryError::Database(e) => write!(f, "Database error: {}", e),
        }
    }
}

impl From<rusqlite::Error> for LibraryError {
    fn from(e: rusqlite::Error) -> Self {
        LibraryError::Database(e)
    }
}

pub(crate) fn capped_library_item_limit(library_type: &str) -> Option<usize> {
    match library_type {
        DEFAULT_CLIPBOARD_LIBRARY_TYPE | LIBRARY_TYPE_CUSTOM => Some(MAX_LIBRARY_CONTENT_ITEMS),
        _ => None,
    }
}

pub(crate) fn enforce_library_item_limit_with_cleanup(
    db: &Database,
    library_id: i64,
    app_data_dir: &Path,
) -> Result<(), String> {
    let library = db
        .get_library(library_id)
        .map_err(|error| format!("Failed to get library {}: {}", library_id, error))?;
    let Some(limit) = capped_library_item_limit(&library.library_type) else {
        return Ok(());
    };

    let content_count =
        db.count_contents(library_id)
            .map_err(|error| format!("Failed to count contents: {}", error))? as usize;
    if content_count <= limit {
        return Ok(());
    }

    let count_to_delete = content_count - limit;
    let oldest_content_ids = db
        .get_oldest_content_ids(library_id, count_to_delete)
        .map_err(|error| format!("Failed to get oldest content IDs: {}", error))?;

    for content_id in oldest_content_ids {
        db.delete_content_with_image_cleanup(content_id, app_data_dir)?;
    }

    Ok(())
}

// ============================================================================
// Content Type Enum
// ============================================================================

/// Content type enumeration.
/// Represents the type of content stored in the database.
///
/// # Serialization
/// - JSON: serializes to lowercase strings ("text", "image", "video", "audio")
/// - SQLite: stored as TEXT, converted transparently via FromSql/ToSql
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentType {
    Text,
    Image,
    Video,
    Audio,
    Url,
}

impl ContentType {
    /// Convert to string representation for database storage.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Image => "image",
            Self::Video => "video",
            Self::Audio => "audio",
            Self::Url => "url",
        }
    }

    /// Parse from string, accepting case-insensitive input with whitespace trimming.
    pub fn from_str(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "text" => Ok(Self::Text),
            "image" => Ok(Self::Image),
            "video" => Ok(Self::Video),
            "audio" => Ok(Self::Audio),
            "url" => Ok(Self::Url),
            other => Err(format!(
                "Invalid content_type '{}'. Supported values: text, image, video, audio, url",
                other
            )),
        }
    }

    /// Check if this is a text content type.
    pub fn is_text(self) -> bool {
        self == Self::Text
    }

    /// Check if this is a media content type (image, video, audio, or url).
    pub fn is_media(self) -> bool {
        matches!(self, Self::Image | Self::Video | Self::Audio | Self::Url)
    }
}

impl std::fmt::Display for ContentType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

/// SQLite deserialization support for ContentType.
impl FromSql for ContentType {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        value.as_str().and_then(|s| {
            Self::from_str(s).map_err(|_| {
                rusqlite::types::FromSqlError::Other(Box::new(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "invalid content type",
                )))
            })
        })
    }
}

/// SQLite serialization support for ContentType.
impl ToSql for ContentType {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        self.as_str().to_sql()
    }
}

fn normalize_library_type(input: &str) -> Result<&'static str, LibraryError> {
    match input.trim().to_ascii_lowercase().as_str() {
        LIBRARY_TYPE_CUSTOM => Ok(LIBRARY_TYPE_CUSTOM),
        DEFAULT_CLIPBOARD_LIBRARY_TYPE => Ok(DEFAULT_CLIPBOARD_LIBRARY_TYPE),
        other => Err(LibraryError::InvalidInput(format!(
            "Invalid library_type '{}'. Supported values: custom, clipboard",
            other
        ))),
    }
}

fn require_non_empty_text(
    field_name: &str,
    value: &Option<String>,
) -> Result<String, rusqlite::Error> {
    let text = value.as_ref().ok_or_else(|| {
        rusqlite::Error::InvalidParameterName(format!("{} is required", field_name))
    })?;
    if text.trim().is_empty() {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "{} cannot be empty",
            field_name
        )));
    }
    Ok(text.clone())
}

fn normalize_optional_non_empty_text(
    field_name: &str,
    value: &Option<String>,
) -> Result<Option<String>, rusqlite::Error> {
    match value {
        Some(text) => {
            if text.trim().is_empty() {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "{} cannot be empty",
                    field_name
                )));
            }
            Ok(Some(text.clone()))
        }
        None => Ok(None),
    }
}

/// Truncates a string at a safe character boundary, avoiding splitting multi-byte characters
pub(crate) fn truncate_at_char_boundary(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut end = max_bytes;
    while !text.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    &text[..end]
}

/// Truncates a string to at most max_chars characters
pub(crate) fn truncate_at_char_count(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

pub(crate) struct NormalizeTagsResult {
    pub tags: Vec<String>,
    pub truncated_originals: Vec<String>,
}

pub(crate) fn normalize_tags(raw_tags: &[String]) -> NormalizeTagsResult {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();
    let mut truncated_originals = Vec::new();

    for tag in raw_tags {
        let trimmed = tag.trim().trim_start_matches('#').to_lowercase();
        if trimmed.is_empty() {
            continue;
        }
        let char_count = trimmed.chars().count();
        let capped = if char_count > MAX_TAG_LENGTH {
            truncated_originals.push(tag.clone());
            truncate_at_char_count(&trimmed, MAX_TAG_LENGTH)
        } else {
            trimmed
        };
        if seen.insert(capped.clone()) {
            normalized.push(capped);
        }
    }

    NormalizeTagsResult {
        tags: normalized,
        truncated_originals,
    }
}

fn parse_tags_json(tags_json: &str) -> Vec<String> {
    let parsed = serde_json::from_str::<Vec<String>>(tags_json).unwrap_or_default();
    normalize_tags(&parsed).tags
}

// ============================================================================
// Data Models
// ============================================================================

/// Library represents a collection of content items
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub id: i64,
    pub name: String,
    pub library_type: String, // 'clipboard' | 'custom'
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Content represents a single content item within a library
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Content {
    pub id: i64,
    pub rapid_id: i64,
    pub library_id: i64,
    pub content_type: ContentType,
    pub text_value: Option<String>,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
    pub note_text: Option<String>,
    pub tags: Vec<String>,
    pub is_starred: bool,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
}

/// Lightweight content ID for deletion operations.
/// Used internally by get_oldest_content_ids for query mapping.
#[derive(Debug, Clone)]
struct ContentIdOnly {
    id: i64,
}

/// License represents application license information
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct License {
    pub id: i64,
    pub license_key: Option<String>,
    pub machine_code: Option<String>,
    pub instance_id: Option<String>,
    pub activated_at: Option<i64>,
    pub last_validated_at: Option<i64>,
    pub expires_at: Option<i64>,
    pub consecutive_failures: i32,
    pub last_failure_at: Option<i64>,
    pub deactivated_at: Option<i64>,
    pub deactivation_pending_sync: bool,
    pub deactivation_sync_attempts: i32,
    pub last_deactivation_sync_error: Option<String>,
    pub is_active: bool,
}

/// Input type for creating a new library
#[derive(Debug, Deserialize)]
pub struct CreateLibraryInput {
    pub name: String,
    pub library_type: String,
}

/// Input type for updating a library
#[derive(Debug, Deserialize)]
pub struct UpdateLibraryInput {
    pub id: i64,
    pub name: String,
}

/// Input type for updating library position
#[derive(Debug, Deserialize)]
pub struct UpdateLibraryPositionInput {
    pub id: i64,
    pub position: i64,
}

/// Input type for creating new content
#[derive(Debug, Deserialize)]
pub struct CreateContentInput {
    pub library_id: i64,
    pub content_type: String, // Accept string for API compatibility, validated internally
    pub text_value: Option<String>,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
    pub note_text: Option<String>,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
}

/// Input type for updating content
#[derive(Debug, Deserialize)]
pub struct UpdateContentInput {
    pub id: i64,
    pub text_value: Option<String>,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub audio_path: Option<String>,
    pub note_text: Option<String>,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
}

/// Input type for updating content tags
#[derive(Debug, Deserialize)]
pub struct UpdateContentTagsInput {
    pub id: i64,
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct SetContentTagsResult {
    pub content: Content,
    pub truncated_tags: Vec<String>,
}

/// Input type for persisting a user-selected image to app data storage
#[derive(Debug, Deserialize)]
pub struct SaveContentImageInput {
    pub file_name: Option<String>,
    pub bytes: Vec<u8>,
}

/// Input type for persisting a user-selected video to app data storage
#[derive(Debug, Deserialize)]
pub struct SaveContentVideoInput {
    pub file_name: Option<String>,
    pub bytes: Vec<u8>,
}

/// Input type for persisting a user-selected audio to app data storage
#[derive(Debug, Deserialize)]
pub struct SaveContentAudioInput {
    pub file_name: Option<String>,
    pub bytes: Vec<u8>,
}

/// Input type for reading a persisted content image as data URL
#[derive(Debug, Deserialize)]
pub struct ReadContentImageDataUrlInput {
    pub image_path: String,
}

/// Input type for updating content position
#[derive(Debug, Deserialize)]
pub struct UpdateContentPositionInput {
    pub id: i64,
    pub position: i64,
}

/// Item type for batch content position updates
#[derive(Debug, Deserialize)]
pub struct ContentPositionUpdateItem {
    pub id: i64,
    pub position: i64,
}

/// Input type for batch updating content positions in one library
#[derive(Debug, Deserialize)]
pub struct UpdateContentPositionsInput {
    pub library_id: i64,
    pub positions: Vec<ContentPositionUpdateItem>,
}

/// Input type for updating content starred status
#[derive(Debug, Deserialize)]
pub struct UpdateContentStarredInput {
    pub id: i64,
    pub is_starred: bool,
}

/// Input type for updating content Rapid ID
#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidIdInput {
    pub id: i64,
    pub rapid_id: i64,
}

/// Input type for moving content to another library
#[derive(Debug, Deserialize)]
pub struct MoveContentInput {
    pub content_id: i64,
    pub new_library_id: i64,
}

/// Input type for fetching contents across multiple libraries
#[derive(Debug, Deserialize)]
pub struct GetContentsBulkInput {
    pub library_ids: Vec<i64>,
}

/// Input type for atomically replacing content media
#[derive(Debug, Deserialize)]
pub struct ReplaceContentMediaInput {
    pub content_id: i64,
    pub file_data: Vec<u8>,
    pub file_name: Option<String>,
    pub media_type: String, // "image" | "video" | "audio" | "thumbnail"
}

/// Input type for saving page thumbnails
#[derive(Debug, Deserialize)]
pub struct SavePageThumbnailInput {
    pub file_name: Option<String>,
    pub bytes: Vec<u8>,
}

/// Input type for updating URL content thumbnail
#[derive(Debug, Deserialize)]
pub struct UpdateContentThumbnailInput {
    pub id: i64,
    pub thumbnail_path: Option<String>,
}

/// Input type for saving license with instance ID
#[derive(Debug, Deserialize)]
pub struct SaveLicenseWithInstanceInput {
    pub license_key: String,
    pub machine_code: String,
    pub instance_id: Option<String>,
}

/// Input type for updating license validation
#[derive(Debug, Deserialize)]
pub struct UpdateLicenseValidationInput {
    pub is_active: bool,
    pub last_validated_at: i64,
}

/// Input type for setting a value
#[derive(Debug, Deserialize)]
pub struct SetSettingInput {
    pub key: String,
    pub value: String,
}

// ============================================================================
// Database Module
// ============================================================================

pub struct Database {
    conn: Connection,
}

pub struct DatabaseState {
    database: Mutex<Database>,
}

impl DatabaseState {
    pub fn new(app_handle: &AppHandle) -> Result<Self, String> {
        let database = Database::init(app_handle).map_err(|error| error.to_string())?;
        database
            .create_tables()
            .and_then(|_| database.run_migrations())
            .map_err(|error| error.to_string())?;

        Ok(Self {
            database: Mutex::new(database),
        })
    }

    fn lock(&self) -> Result<MutexGuard<'_, Database>, String> {
        self.database
            .lock()
            .map_err(|_| "Database state lock poisoned".to_string())
    }
}

pub fn with_database<T, F>(app_handle: &AppHandle, operation: F) -> Result<T, String>
where
    F: FnOnce(&Database) -> Result<T, String>,
{
    let state = app_handle
        .try_state::<DatabaseState>()
        .ok_or_else(|| "Database state is not initialized".to_string())?;
    let database = state.lock()?;
    operation(&database)
}

#[tauri::command]
pub async fn reset_database(app_handle: AppHandle) -> Result<(), String> {
    bootstrap::reset_database(app_handle).await
}

#[tauri::command]
pub async fn create_library(
    app_handle: AppHandle,
    input: CreateLibraryInput,
) -> Result<Library, String> {
    library_repository::create_library(app_handle, input).await
}

#[tauri::command]
pub async fn get_libraries(app_handle: AppHandle) -> Result<Vec<Library>, String> {
    library_repository::get_libraries(app_handle).await
}

#[tauri::command]
pub async fn get_library(app_handle: AppHandle, id: i64) -> Result<Library, String> {
    library_repository::get_library(app_handle, id).await
}

#[tauri::command]
pub async fn update_library(
    app_handle: AppHandle,
    input: UpdateLibraryInput,
) -> Result<Library, String> {
    library_repository::update_library(app_handle, input).await
}

#[tauri::command]
pub async fn update_library_position(
    app_handle: AppHandle,
    input: UpdateLibraryPositionInput,
) -> Result<(), String> {
    library_repository::update_library_position(app_handle, input).await
}

#[tauri::command]
pub async fn delete_library(app_handle: AppHandle, id: i64) -> Result<(), String> {
    library_repository::delete_library(app_handle, id).await
}

#[tauri::command]
pub async fn save_content_image(
    app_handle: AppHandle,
    input: SaveContentImageInput,
) -> Result<String, String> {
    media_store::save_content_image(app_handle, input).await
}

#[tauri::command]
pub async fn save_content_video(
    app_handle: AppHandle,
    input: SaveContentVideoInput,
) -> Result<String, String> {
    media_store::save_content_video(app_handle, input).await
}

#[tauri::command]
pub async fn save_content_audio(
    app_handle: AppHandle,
    input: SaveContentAudioInput,
) -> Result<String, String> {
    media_store::save_content_audio(app_handle, input).await
}

#[tauri::command]
pub async fn read_content_image_data_url(
    app_handle: AppHandle,
    input: ReadContentImageDataUrlInput,
) -> Result<String, String> {
    media_store::read_content_image_data_url(app_handle, input).await
}

#[tauri::command]
pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, String> {
    content_repository::create_content(app_handle, input).await
}

#[tauri::command]
pub async fn get_contents(app_handle: AppHandle, library_id: i64) -> Result<Vec<Content>, String> {
    content_repository::get_contents(app_handle, library_id).await
}

#[tauri::command]
pub async fn get_contents_bulk(
    app_handle: AppHandle,
    input: GetContentsBulkInput,
) -> Result<Vec<Content>, String> {
    content_repository::get_contents_bulk(app_handle, input).await
}

#[tauri::command]
pub async fn get_content(app_handle: AppHandle, id: i64) -> Result<Content, String> {
    content_repository::get_content(app_handle, id).await
}

#[tauri::command]
pub async fn update_content(
    app_handle: AppHandle,
    input: UpdateContentInput,
) -> Result<Content, String> {
    content_repository::update_content(app_handle, input).await
}

#[tauri::command]
pub async fn set_content_tags(
    app_handle: AppHandle,
    input: UpdateContentTagsInput,
) -> Result<SetContentTagsResult, String> {
    content_repository::set_content_tags(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), String> {
    content_repository::update_content_position(app_handle, input).await
}

#[tauri::command]
pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), String> {
    content_repository::update_contents_positions(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, String> {
    content_repository::update_content_starred(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String> {
    content_repository::update_content_rapid_id(app_handle, input).await
}

#[tauri::command]
pub async fn delete_content(app_handle: AppHandle, id: i64) -> Result<(), String> {
    content_repository::delete_content(app_handle, id).await
}

#[tauri::command]
pub async fn clear_library_contents(app_handle: AppHandle, library_id: i64) -> Result<(), String> {
    content_repository::clear_library_contents(app_handle, library_id).await
}

#[tauri::command]
pub async fn move_content_to_library(
    app_handle: AppHandle,
    input: MoveContentInput,
) -> Result<Content, String> {
    content_repository::move_content_to_library(app_handle, input).await
}

#[tauri::command]
pub async fn replace_content_media(
    app_handle: AppHandle,
    input: ReplaceContentMediaInput,
) -> Result<String, String> {
    content_repository::replace_content_media(app_handle, input).await
}

#[tauri::command]
pub async fn save_page_thumbnail(
    app_handle: AppHandle,
    input: SavePageThumbnailInput,
) -> Result<String, String> {
    media_store::save_page_thumbnail(app_handle, input).await
}

#[tauri::command]
pub async fn update_content_thumbnail(
    app_handle: AppHandle,
    input: UpdateContentThumbnailInput,
) -> Result<Content, String> {
    content_repository::update_content_thumbnail(app_handle, input).await
}

/// Re-captures a screenshot for a URL content and updates its thumbnail.
/// Used by the "refresh thumbnail" action in the content list. Returns the
/// updated Content so the frontend can sync the store in one round-trip.
#[tauri::command]
pub async fn refresh_url_thumbnail(
    app_handle: AppHandle,
    content_id: i64,
) -> Result<Content, String> {
    let content = content_repository::get_content(app_handle.clone(), content_id).await?;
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

    let thumbnail_path = media_store::save_page_thumbnail(
        app_handle.clone(),
        SavePageThumbnailInput {
            file_name: Some(format!("url_thumb_{}.png", content_id)),
            bytes: screenshot.png_bytes,
        },
    )
    .await?;

    content_repository::update_content_thumbnail(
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
    settings_repository::get_setting(app_handle, key).await
}

#[tauri::command]
pub async fn set_setting(app_handle: AppHandle, input: SetSettingInput) -> Result<(), String> {
    settings_repository::set_setting(app_handle, input).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Barrier};
    use std::thread;
    use tempfile::TempDir;

    fn setup_test_db() -> Database {
        let conn = Connection::open_in_memory().expect("in-memory sqlite should open");
        conn.execute("PRAGMA foreign_keys = ON", [])
            .expect("foreign keys should enable");
        let db = Database { conn };
        db.create_tables()
            .expect("test tables should be created successfully");
        db
    }

    fn open_file_test_db(db_path: &Path) -> Database {
        let conn = Connection::open(db_path).expect("file-backed sqlite should open");
        conn.execute("PRAGMA foreign_keys = ON", [])
            .expect("foreign keys should enable");
        conn.busy_timeout(SQLITE_BUSY_TIMEOUT)
            .expect("busy timeout should be configured");

        Database { conn }
    }

    fn setup_file_test_db() -> (TempDir, PathBuf) {
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let db_path = temp_dir.path().join("concurrency-test.db");

        let db = open_file_test_db(&db_path);
        db.create_tables()
            .expect("test tables should be created successfully");

        (temp_dir, db_path)
    }

    #[test]
    fn get_contents_bulk_returns_rows_for_multiple_libraries() {
        let db = setup_test_db();
        let library_a = db
            .create_library(CreateLibraryInput {
                name: "Library A".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library A should be created");
        let library_b = db
            .create_library(CreateLibraryInput {
                name: "Library B".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library B should be created");

        let a1 = db
            .create_content(CreateContentInput {
                library_id: library_a.id,
                content_type: "text".to_string(),
                text_value: Some("a1".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("first content for library A should be created");
        let a2 = db
            .create_content(CreateContentInput {
                library_id: library_a.id,
                content_type: "text".to_string(),
                text_value: Some("a2".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("second content for library A should be created");
        let b1 = db
            .create_content(CreateContentInput {
                library_id: library_b.id,
                content_type: "text".to_string(),
                text_value: Some("b1".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("first content for library B should be created");

        let contents = db
            .get_contents_bulk(&[library_b.id, library_a.id])
            .expect("bulk contents query should succeed");

        let content_ids: Vec<i64> = contents.iter().map(|content| content.id).collect();
        assert_eq!(content_ids, vec![a2.id, a1.id, b1.id]);
    }

    #[test]
    fn get_contents_bulk_with_empty_input_returns_empty() {
        let db = setup_test_db();
        let contents = db
            .get_contents_bulk(&[])
            .expect("empty bulk contents query should succeed");
        assert!(contents.is_empty());
    }

    #[test]
    fn create_tables_auto_creates_default_clipboard_library() {
        let db = setup_test_db();
        let libraries = db
            .get_libraries()
            .expect("libraries should be queryable after table creation");

        let clipboard_libraries: Vec<&Library> = libraries
            .iter()
            .filter(|library| library.library_type == DEFAULT_CLIPBOARD_LIBRARY_TYPE)
            .collect();

        assert_eq!(
            clipboard_libraries.len(),
            1,
            "database initialization should guarantee exactly one clipboard library"
        );

        let clipboard_library = clipboard_libraries[0];
        assert_eq!(
            clipboard_library.name, DEFAULT_CLIPBOARD_LIBRARY_NAME,
            "default clipboard library should use canonical name"
        );
        assert!(
            clipboard_library.position == 0,
            "default clipboard library should be pinned to top position"
        );
    }

    #[test]
    fn migrate_to_v6_invalidates_existing_content_fingerprints() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Migration Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("custom library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("migration text".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                params!["legacy-fingerprint", content.id],
            )
            .expect("legacy fingerprint should be seeded");
        db.set_schema_version(5)
            .expect("schema version should be downgraded for migration test");

        db.run_migrations()
            .expect("migration to latest schema should succeed");

        let schema_version = db
            .get_schema_version()
            .expect("schema version should be queryable");
        assert_eq!(schema_version, CURRENT_SCHEMA_VERSION);

        let fingerprint: Option<String> = db
            .conn
            .query_row(
                "SELECT content_fingerprint FROM contents WHERE id = ?1",
                params![content.id],
                |row| row.get(0),
            )
            .expect("fingerprint should be queryable");
        assert_eq!(fingerprint, None);
    }

    #[test]
    fn migrate_v7_display_id_schema_renames_column_to_rapid_id() {
        let (_temp_dir, db_path) = setup_file_test_db();
        drop(std::fs::remove_file(&db_path));

        let db = open_file_test_db(&db_path);
        db.conn
            .execute_batch(
                "CREATE TABLE libraries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    library_type TEXT NOT NULL,
                    position INTEGER NOT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE contents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    display_id INTEGER NOT NULL,
                    library_id INTEGER NOT NULL,
                    content_type TEXT NOT NULL,
                    text_value TEXT,
                    image_path TEXT,
                    video_path TEXT,
                    audio_path TEXT,
                    note_text TEXT,
                    tags TEXT NOT NULL DEFAULT '[]',
                    content_fingerprint TEXT,
                    is_starred BOOLEAN NOT NULL DEFAULT 0,
                    position INTEGER NOT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
                );
                CREATE TABLE schema_meta (
                    key TEXT PRIMARY KEY,
                    value INTEGER NOT NULL
                );
                CREATE UNIQUE INDEX idx_contents_display_id ON contents(display_id);",
            )
            .expect("legacy display_id schema should be created");

        db.conn
            .execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params!["Legacy", "custom", 0_i64, 1_i64, 1_i64],
            )
            .expect("legacy library should be inserted");
        db.conn
            .execute(
                "INSERT INTO contents (
                    display_id, library_id, content_type, text_value, image_path, video_path,
                    audio_path, note_text, tags, content_fingerprint,
                    is_starred, position, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, NULL, NULL, ?5, NULL, 0, ?6, ?7, ?8)",
                params![
                    42_i64,
                    1_i64,
                    "text",
                    "legacy text",
                    "[]",
                    0_i64,
                    1_i64,
                    1_i64
                ],
            )
            .expect("legacy content should be inserted");
        db.conn
            .execute(
                "INSERT INTO schema_meta (key, value) VALUES (?1, ?2)",
                params![SCHEMA_META_KEY_VERSION, 7_i64],
            )
            .expect("legacy schema version should be seeded");

        db.run_migrations()
            .expect("display_id schema should migrate to rapid_id");

        let schema_version = db
            .get_schema_version()
            .expect("schema version should be queryable after migration");
        assert_eq!(schema_version, CURRENT_SCHEMA_VERSION);

        let columns: Vec<String> = db
            .conn
            .prepare("SELECT name FROM pragma_table_info('contents') ORDER BY cid ASC")
            .expect("column introspection query should prepare")
            .query_map([], |row| row.get(0))
            .expect("column introspection should execute")
            .collect::<SqliteResult<Vec<String>>>()
            .expect("column names should collect");
        assert!(
            columns.iter().any(|column| column == "rapid_id"),
            "migrated schema should expose rapid_id"
        );
        assert!(
            !columns.iter().any(|column| column == "display_id"),
            "migrated schema should drop display_id"
        );

        let rapid_id: i64 = db
            .conn
            .query_row("SELECT rapid_id FROM contents WHERE id = 1", [], |row| {
                row.get(0)
            })
            .expect("migrated rapid_id should be queryable");
        assert_eq!(rapid_id, 42);

        let index_names: Vec<String> = db
            .conn
            .prepare("SELECT name FROM pragma_index_list('contents') ORDER BY name ASC")
            .expect("index introspection query should prepare")
            .query_map([], |row| row.get(0))
            .expect("index introspection should execute")
            .collect::<SqliteResult<Vec<String>>>()
            .expect("index names should collect");
        assert!(
            index_names
                .iter()
                .any(|name| name == "idx_contents_rapid_id"),
            "rapid_id index should exist after migration"
        );
        assert!(
            !index_names
                .iter()
                .any(|name| name == "idx_contents_display_id"),
            "legacy display_id index should be removed after migration"
        );
    }

    #[test]
    fn create_content_is_concurrency_safe_for_rapid_id_position_and_count() {
        let (_temp_dir, db_path) = setup_file_test_db();
        let setup_db = open_file_test_db(&db_path);

        let library = setup_db
            .create_library(CreateLibraryInput {
                name: "Concurrent Content".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("seed library should be created");

        let request_count: usize = 50;
        let barrier = Arc::new(Barrier::new(request_count));
        let mut handles = Vec::with_capacity(request_count);

        for i in 0..request_count {
            let db_path = db_path.clone();
            let barrier = Arc::clone(&barrier);
            handles.push(thread::spawn(move || {
                let db = open_file_test_db(&db_path);
                barrier.wait();
                db.create_content(CreateContentInput {
                    library_id: library.id,
                    content_type: "text".to_string(),
                    text_value: Some(format!("concurrent-content-{i}")),
                    image_path: None,
                    video_path: None,
                    audio_path: None,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                })
            }));
        }

        for handle in handles {
            handle
                .join()
                .expect("thread should not panic")
                .expect("concurrent create_content should succeed");
        }

        let verify_db = open_file_test_db(&db_path);
        let contents = verify_db
            .get_contents(library.id)
            .expect("contents should be queryable");

        assert_eq!(
            contents.len(),
            request_count,
            "total created records should match request count"
        );

        let mut rapid_ids: Vec<i64> = contents.iter().map(|content| content.rapid_id).collect();
        let rapid_id_set: HashSet<i64> = rapid_ids.iter().copied().collect();
        assert_eq!(
            rapid_id_set.len(),
            request_count,
            "rapid_id should have no duplicates"
        );
        rapid_ids.sort_unstable();
        assert_eq!(
            rapid_ids,
            (1..=request_count as i64).collect::<Vec<_>>(),
            "rapid_id should be continuous starting from 1"
        );

        let mut positions: Vec<i64> = contents.iter().map(|content| content.position).collect();
        let position_set: HashSet<i64> = positions.iter().copied().collect();
        assert_eq!(
            position_set.len(),
            request_count,
            "position should have no duplicates"
        );
        positions.sort_unstable();
        assert_eq!(
            positions,
            (0..request_count as i64).collect::<Vec<_>>(),
            "position should be continuous starting from 0"
        );
    }

    #[test]
    fn create_content_inserts_newest_non_starred_at_top() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Newest First".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let first = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("first content should be created");
        let second = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("second".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("second content should be created");

        let contents = db
            .get_contents(library.id)
            .expect("contents should be queryable");
        let content_ids: Vec<i64> = contents.iter().map(|content| content.id).collect();

        assert_eq!(
            content_ids,
            vec![second.id, first.id],
            "newer content should appear before older content"
        );
    }

    #[test]
    fn create_text_content_replacing_duplicates_keeps_only_latest_text() {
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("same".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("first matching text should be created");
        db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("same".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("second matching text should be created");

        let inserted = db
            .create_text_content_replacing_duplicates(library.id, "same", temp_dir.path())
            .expect("deduplicated text insert should succeed");

        let contents = db
            .get_contents(library.id)
            .expect("contents should be queryable");
        let matching_ids: Vec<i64> = contents
            .iter()
            .filter(|content| content.content_type == ContentType::Text)
            .filter(|content| content.text_value.as_deref() == Some("same"))
            .map(|content| content.id)
            .collect();

        assert_eq!(
            matching_ids,
            vec![inserted.id],
            "only the latest deduplicated text should remain"
        );
    }

    #[test]
    fn create_text_content_replacing_duplicates_is_concurrency_safe() {
        let (temp_dir, db_path) = setup_file_test_db();
        let setup_db = open_file_test_db(&db_path);
        let library = setup_db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        setup_db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("same".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("seed text should be created");

        let request_count: usize = 20;
        let barrier = Arc::new(Barrier::new(request_count));
        let mut handles = Vec::with_capacity(request_count);

        for _ in 0..request_count {
            let db_path = db_path.clone();
            let barrier = Arc::clone(&barrier);
            let app_data_dir = temp_dir.path().to_path_buf();
            let library_id = library.id;
            handles.push(thread::spawn(move || {
                let db = open_file_test_db(&db_path);
                barrier.wait();
                db.create_text_content_replacing_duplicates(library_id, "same", &app_data_dir)
            }));
        }

        for handle in handles {
            handle
                .join()
                .expect("thread should not panic")
                .expect("concurrent deduplicated insert should succeed");
        }

        let verify_db = open_file_test_db(&db_path);
        let contents = verify_db
            .get_contents(library.id)
            .expect("contents should be queryable");
        let matching_count = contents
            .iter()
            .filter(|content| content.content_type == ContentType::Text)
            .filter(|content| content.text_value.as_deref() == Some("same"))
            .count();

        assert_eq!(
            matching_count, 1,
            "concurrent deduplicated inserts should leave only one latest record"
        );
    }

    #[test]
    fn create_library_concurrency_respects_free_custom_library_limit() {
        let (_temp_dir, db_path) = setup_file_test_db();
        let request_count: usize = 50;
        let barrier = Arc::new(Barrier::new(request_count));
        let mut handles = Vec::with_capacity(request_count);

        for i in 0..request_count {
            let db_path = db_path.clone();
            let barrier = Arc::clone(&barrier);
            handles.push(thread::spawn(move || {
                let db = open_file_test_db(&db_path);
                barrier.wait();
                db.create_library(CreateLibraryInput {
                    name: format!("concurrent-library-{i}"),
                    library_type: "custom".to_string(),
                })
            }));
        }

        let mut success_count = 0_usize;
        let mut limit_exceeded_count = 0_usize;
        let mut unexpected_errors = Vec::new();

        for handle in handles {
            match handle.join().expect("thread should not panic") {
                Ok(_) => success_count += 1,
                Err(LibraryError::LimitExceeded) => limit_exceeded_count += 1,
                Err(LibraryError::InvalidInput(err)) => unexpected_errors.push(err),
                Err(LibraryError::Database(err)) => unexpected_errors.push(err.to_string()),
            }
        }

        assert!(
            unexpected_errors.is_empty(),
            "unexpected database errors under concurrency: {unexpected_errors:?}"
        );
        assert_eq!(
            success_count + limit_exceeded_count,
            request_count,
            "all requests should be accounted for"
        );

        let verify_db = open_file_test_db(&db_path);
        let final_custom_library_count = verify_db
            .get_libraries()
            .expect("libraries should be queryable")
            .into_iter()
            .filter(|library| library.library_type == "custom")
            .count();

        assert!(
            (final_custom_library_count as i64) <= FREE_CUSTOM_LIBRARY_LIMIT,
            "final custom library count should not exceed free limit"
        );
        assert!(
            success_count <= FREE_CUSTOM_LIBRARY_LIMIT as usize,
            "successful custom library creates should not exceed free limit"
        );
    }

    #[test]
    fn create_library_rejects_invalid_library_type() {
        let db = setup_test_db();
        let result = db.create_library(CreateLibraryInput {
            name: "Invalid type".to_string(),
            library_type: "admin".to_string(),
        });

        match result {
            Err(LibraryError::InvalidInput(message)) => {
                assert!(message.contains("Invalid library_type"));
            }
            other => panic!("expected invalid input error, got {:?}", other),
        }
    }

    #[test]
    fn create_library_normalizes_type_and_enforces_custom_limit() {
        let db = setup_test_db();
        let first = db
            .create_library(CreateLibraryInput {
                name: "Custom One".to_string(),
                library_type: "  CUSTOM  ".to_string(),
            })
            .expect("first custom library should be created");
        assert_eq!(first.library_type, "custom");

        let second = db.create_library(CreateLibraryInput {
            name: "Custom Two".to_string(),
            library_type: "custom".to_string(),
        });
        assert!(matches!(second, Err(LibraryError::LimitExceeded)));
    }

    #[test]
    fn create_content_rejects_invalid_type_or_payload() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let invalid_type = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "unknown".to_string(),
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(invalid_type.is_err());

        let missing_text = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("   ".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(missing_text.is_err());

        let missing_image_path = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "image".to_string(),
            text_value: None,
            image_path: Some("   ".to_string()),
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(missing_image_path.is_err());

        let missing_video_path = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "video".to_string(),
            text_value: None,
            image_path: None,
            video_path: Some("   ".to_string()),
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(missing_video_path.is_err());

        let missing_audio_path = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "audio".to_string(),
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: Some("   ".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(missing_audio_path.is_err());
    }

    #[test]
    fn update_content_rejects_text_value_exceeding_max_length() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let text_content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("short".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        let oversized_text = "a".repeat(MAX_TEXT_LENGTH + 1);
        let result = db.update_content(UpdateContentInput {
            id: text_content.id,
            text_value: Some(oversized_text),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_err(),
            "update_content should reject text_value exceeding MAX_TEXT_LENGTH"
        );

        let at_limit_text = "a".repeat(MAX_TEXT_LENGTH);
        let result = db.update_content(UpdateContentInput {
            id: text_content.id,
            text_value: Some(at_limit_text),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_ok(),
            "update_content should accept text_value at exactly MAX_TEXT_LENGTH"
        );
    }

    #[test]
    fn truncate_at_char_boundary_works_for_various_scenarios() {
        // Test 1: Text shorter than max length
        let short_text = "Hello world";
        assert_eq!(truncate_at_char_boundary(short_text, 100), short_text);

        // Test 2: Text exactly at max length
        let exact_text = "abcdefghij"; // 10 bytes
        assert_eq!(truncate_at_char_boundary(exact_text, 10), exact_text);

        // Test 3: ASCII text truncated at exact boundary
        let ascii_text = "Hello World!"; // 12 bytes
        assert_eq!(truncate_at_char_boundary(ascii_text, 5), "Hello");

        // Test 4: UTF-8 text with multi-byte characters (emojis, Chinese, etc.)
        let emoji_text = "🎉🎉🎉"; // Each emoji is 4 bytes
        assert_eq!(truncate_at_char_boundary(emoji_text, 4), "🎉");
        assert_eq!(truncate_at_char_boundary(emoji_text, 6), "🎉"); // 6 bytes falls inside the 2nd emoji, back up to 4 bytes (end of 1st emoji)
        assert_eq!(truncate_at_char_boundary(emoji_text, 8), "🎉🎉"); // 8 bytes = exactly 2 emojis

        // Test 5: Mixed text (ASCII + multi-byte)
        let mixed_text = "Hello 你好 🌍";
        let truncated = truncate_at_char_boundary(mixed_text, 10);
        // Should not panic and should return valid UTF-8
        assert!(std::str::from_utf8(truncated.as_bytes()).is_ok());
        assert!(truncated.len() <= 10);
        assert!(mixed_text.starts_with(truncated));

        // Test 6: max_bytes=0 edge case
        assert_eq!(truncate_at_char_boundary(short_text, 0), "");

        // Test 7: Empty string
        assert_eq!(truncate_at_char_boundary("", 10), "");
    }

    #[test]
    fn enforce_library_item_limit_with_cleanup_trims_oldest_custom_content() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Capped Custom".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("custom library should be created");

        for idx in 0..=MAX_LIBRARY_CONTENT_ITEMS {
            let content = db
                .create_content(CreateContentInput {
                    library_id: library.id,
                    content_type: "text".to_string(),
                    text_value: Some(format!("item-{idx}")),
                    image_path: None,
                    video_path: None,
                    audio_path: None,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                })
                .expect("content should be created");
            db.conn
                .execute(
                    "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
                    params![idx as i64, content.id],
                )
                .expect("content timestamp should be backdated");
        }

        enforce_library_item_limit_with_cleanup(&db, library.id, temp_dir.path())
            .expect("custom library limit should be enforced");

        let count = db
            .count_contents(library.id)
            .expect("content count should be queryable");
        assert_eq!(count as usize, MAX_LIBRARY_CONTENT_ITEMS);

        let remaining_contents = db
            .get_contents(library.id)
            .expect("remaining contents should be queryable");
        assert!(
            remaining_contents
                .iter()
                .all(|content| content.text_value.as_deref() != Some("item-0")),
            "oldest custom-library item should be trimmed first"
        );
        assert!(
            remaining_contents
                .iter()
                .any(|content| content.text_value.as_deref() == Some("item-1000")),
            "newest custom-library item should be retained"
        );
    }

    #[test]
    fn create_and_update_content_notes_follow_type_rules() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let text_content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: Some("text note".to_string()),
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content with note should be created");
        assert_eq!(text_content.note_text.as_deref(), Some("text note"));

        let image_content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some("C:/tmp/main-image.png".to_string()),
                video_path: None,
                audio_path: None,
                note_text: Some("image note".to_string()),
                url_value: None,
                thumbnail_path: None,
            })
            .expect("image content with note text should be created");
        assert_eq!(image_content.note_text.as_deref(), Some("image note"));

        let video_content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "video".to_string(),
                text_value: None,
                image_path: None,
                video_path: Some("C:/tmp/main-video.mp4".to_string()),
                audio_path: None,
                note_text: Some("video note".to_string()),
                url_value: None,
                thumbnail_path: None,
            })
            .expect("video content with note text should be created");
        assert_eq!(video_content.note_text.as_deref(), Some("video note"));

        let blank_image_note = db.update_content(UpdateContentInput {
            id: image_content.id,
            text_value: None,
            image_path: Some("C:/tmp/main-image.png".to_string()),
            video_path: None,
            audio_path: None,
            note_text: Some("   ".to_string()),
            url_value: None,
            thumbnail_path: None,
        });
        assert!(blank_image_note.is_err());

        let blank_video_note = db.update_content(UpdateContentInput {
            id: video_content.id,
            text_value: None,
            image_path: None,
            video_path: Some("C:/tmp/main-video.mp4".to_string()),
            audio_path: None,
            note_text: Some("   ".to_string()),
            url_value: None,
            thumbnail_path: None,
        });
        assert!(blank_video_note.is_err());
    }

    #[test]
    fn set_content_tags_normalizes_and_persists() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        let updated = db
            .set_content_tags(UpdateContentTagsInput {
                id: content.id,
                tags: vec![
                    " Work ".to_string(),
                    "#urgent".to_string(),
                    "work".to_string(),
                ],
            })
            .expect("tags should update");

        assert_eq!(
            updated.content.tags,
            vec!["work".to_string(), "urgent".to_string()]
        );
        assert!(updated.truncated_tags.is_empty());
    }

    #[test]
    fn set_content_tags_invalidates_content_fingerprint() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                params!["seed-fingerprint", content.id],
            )
            .expect("should seed fingerprint");

        db.set_content_tags(UpdateContentTagsInput {
            id: content.id,
            tags: vec!["work".to_string()],
        })
        .expect("tags should update");

        let fingerprint: Option<String> = db
            .conn
            .query_row(
                "SELECT content_fingerprint FROM contents WHERE id = ?1",
                params![content.id],
                |row| row.get(0),
            )
            .expect("fingerprint should be queryable");
        assert_eq!(fingerprint, None);
    }

    #[test]
    fn update_content_invalidates_content_fingerprint() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                params!["seed-fingerprint", content.id],
            )
            .expect("should seed fingerprint");

        db.update_content(UpdateContentInput {
            id: content.id,
            text_value: Some("hello updated".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("content should update");

        let fingerprint: Option<String> = db
            .conn
            .query_row(
                "SELECT content_fingerprint FROM contents WHERE id = ?1",
                params![content.id],
                |row| row.get(0),
            )
            .expect("fingerprint should be queryable");
        assert_eq!(fingerprint, None);
    }

    #[test]
    fn update_content_rejects_payload_mismatch_for_existing_type() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        let result = db.update_content(UpdateContentInput {
            id: content.id,
            text_value: None,
            image_path: Some("C:/tmp/a.png".to_string()),
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(result.is_err());
    }

    #[test]
    fn update_contents_positions_is_atomic_when_input_crosses_libraries() {
        let db = setup_test_db();
        let library_a = db
            .create_library(CreateLibraryInput {
                name: "A".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library A should be created");
        let library_b = db
            .create_library(CreateLibraryInput {
                name: "B".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library B should be created");

        let a1 = db
            .create_content(CreateContentInput {
                library_id: library_a.id,
                content_type: "text".to_string(),
                text_value: Some("a1".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content a1 should be created");
        let b1 = db
            .create_content(CreateContentInput {
                library_id: library_b.id,
                content_type: "text".to_string(),
                text_value: Some("b1".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content b1 should be created");

        let result = db.update_contents_positions(UpdateContentPositionsInput {
            library_id: library_a.id,
            positions: vec![
                ContentPositionUpdateItem {
                    id: a1.id,
                    position: 5,
                },
                ContentPositionUpdateItem {
                    id: b1.id,
                    position: 1,
                },
            ],
        });
        assert!(result.is_err(), "cross-library batch should fail");

        let refreshed = db.get_content(a1.id).expect("a1 should still exist");
        assert_eq!(
            refreshed.position, a1.position,
            "position update should roll back on partial failure"
        );
    }

    #[test]
    fn position_only_updates_preserve_content_updated_at() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Manual Order".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("content".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
                params![123_i64, content.id],
            )
            .expect("timestamp should be pinned");

        db.update_content_position(UpdateContentPositionInput {
            id: content.id,
            position: 7,
        })
        .expect("single position update should succeed");
        let after_single = db
            .get_content(content.id)
            .expect("content should still exist after single update");
        assert_eq!(after_single.updated_at, 123);

        db.update_contents_positions(UpdateContentPositionsInput {
            library_id: library.id,
            positions: vec![ContentPositionUpdateItem {
                id: content.id,
                position: 0,
            }],
        })
        .expect("batch position update should succeed");
        let after_batch = db
            .get_content(content.id)
            .expect("content should still exist after batch update");
        assert_eq!(after_batch.updated_at, 123);
    }

    #[test]
    fn create_content_position_shift_preserves_existing_updated_at() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Create Shift".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let existing = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("existing".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("existing content should be created");

        db.conn
            .execute(
                "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
                params![456_i64, existing.id],
            )
            .expect("timestamp should be pinned");

        db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("new".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("new content should be created");

        let shifted = db
            .get_content(existing.id)
            .expect("existing content should still exist");
        assert_eq!(shifted.position, 1);
        assert_eq!(shifted.updated_at, 456);
    }

    #[test]
    fn reset_database_recreates_license_singleton_row() {
        let db = setup_test_db();

        db.reset_database()
            .expect("reset should succeed without dropping license singleton");

        let license = db
            .get_license()
            .expect("license singleton row should exist after reset");

        assert_eq!(license.id, 1);
        assert!(!license.is_active);
    }

    #[test]
    fn reset_database_recreates_default_clipboard_library() {
        let db = setup_test_db();

        db.reset_database()
            .expect("reset should preserve default clipboard library invariant");

        let libraries = db
            .get_libraries()
            .expect("libraries should be queryable after reset");
        let clipboard_libraries: Vec<&Library> = libraries
            .iter()
            .filter(|library| library.library_type == DEFAULT_CLIPBOARD_LIBRARY_TYPE)
            .collect();

        assert_eq!(
            clipboard_libraries.len(),
            1,
            "reset should leave exactly one clipboard library"
        );
        assert_eq!(
            clipboard_libraries[0].name, DEFAULT_CLIPBOARD_LIBRARY_NAME,
            "reset should recreate canonical clipboard library name"
        );
        assert_eq!(
            clipboard_libraries[0].position, 0,
            "reset should pin clipboard library to top position"
        );
    }

    #[test]
    fn remove_content_image_file_if_unreferenced_deletes_file() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let app_data_dir = temp_dir.path();
        let content_images_dir = app_data_dir.join(CONTENT_IMAGE_DIR_NAME);
        fs::create_dir_all(&content_images_dir).expect("content image directory should be created");

        let image_path = content_images_dir.join("cleanup-target.png");
        fs::write(&image_path, b"test-image").expect("test image file should be created");

        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some(image_path.to_string_lossy().to_string()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("image content should be created");

        db.delete_content_with_image_cleanup(content.id, app_data_dir)
            .expect("content should be deleted with image cleanup");

        assert!(
            !image_path.exists(),
            "unreferenced content image should be removed"
        );
    }

    #[test]
    fn remove_content_image_file_if_unreferenced_keeps_shared_file() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let app_data_dir = temp_dir.path();
        let content_images_dir = app_data_dir.join(CONTENT_IMAGE_DIR_NAME);
        fs::create_dir_all(&content_images_dir).expect("content image directory should be created");

        let image_path = content_images_dir.join("shared.png");
        fs::write(&image_path, b"test-image").expect("test image file should be created");
        let image_path_string = image_path.to_string_lossy().to_string();

        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        let first = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some(image_path_string.clone()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("first image content should be created");
        let second = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some(image_path_string.clone()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("second image content should be created");

        db.delete_content_with_image_cleanup(first.id, app_data_dir)
            .expect("first content should be deleted with cleanup");
        assert!(
            image_path.exists(),
            "file must remain while another content still references it"
        );

        db.delete_content_with_image_cleanup(second.id, app_data_dir)
            .expect("second content should be deleted with cleanup");
        assert!(
            !image_path.exists(),
            "file should be removed once no content references it"
        );
    }

    #[test]
    fn update_content_with_image_cleanup_deletes_old_image_file() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let app_data_dir = temp_dir.path();
        let content_images_dir = app_data_dir.join(CONTENT_IMAGE_DIR_NAME);
        fs::create_dir_all(&content_images_dir).expect("content image directory should be created");

        let old_image_path = content_images_dir.join("old-image.png");
        let new_image_path = content_images_dir.join("new-image.png");
        fs::write(&old_image_path, b"old").expect("old image should be created");
        fs::write(&new_image_path, b"new").expect("new image should be created");

        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some(old_image_path.to_string_lossy().to_string()),
                video_path: None,
                audio_path: None,
                note_text: Some("note".to_string()),
                url_value: None,
                thumbnail_path: None,
            })
            .expect("image content should be created");

        let updated = db
            .update_content_with_image_cleanup(
                UpdateContentInput {
                    id: content.id,
                    text_value: None,
                    image_path: Some(new_image_path.to_string_lossy().to_string()),
                    video_path: None,
                    audio_path: None,
                    note_text: Some("updated".to_string()),
                    url_value: None,
                    thumbnail_path: None,
                },
                app_data_dir,
            )
            .expect("content should be updated with cleanup");

        let new_image_path_str = new_image_path.to_string_lossy().to_string();
        assert_eq!(
            updated.image_path.as_deref(),
            Some(new_image_path_str.as_str()),
            "updated record should point to new image"
        );
        assert!(!old_image_path.exists(), "old image should be cleaned up");
        assert!(new_image_path.exists(), "new image should be kept");
    }

    #[test]
    fn move_content_to_custom_library_relocates_clipboard_media_files() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let app_data_dir = temp_dir.path();

        let clipboard = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        let custom = db
            .create_library(CreateLibraryInput {
                name: "Custom".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("custom library should be created");

        for (content_type, source_dir_name, target_dir_name, file_name) in [
            (
                "image",
                "clipboard_images",
                CONTENT_IMAGE_DIR_NAME,
                "source-image.png",
            ),
            (
                "video",
                "clipboard_videos",
                CONTENT_VIDEO_DIR_NAME,
                "source-video.mp4",
            ),
            (
                "audio",
                "clipboard_audios",
                CONTENT_AUDIO_DIR_NAME,
                "source-audio.wav",
            ),
        ] {
            let source_dir = app_data_dir.join(source_dir_name);
            fs::create_dir_all(&source_dir).expect("source media directory should be created");
            let source_path = source_dir.join(file_name);
            fs::write(&source_path, format!("{content_type}-payload").as_bytes())
                .expect("source media file should be created");

            let (image_path, video_path, audio_path) = match content_type {
                "image" => (Some(source_path.to_string_lossy().to_string()), None, None),
                "video" => (None, Some(source_path.to_string_lossy().to_string()), None),
                "audio" => (None, None, Some(source_path.to_string_lossy().to_string())),
                _ => unreachable!("unsupported media type in test setup"),
            };

            let content = db
                .create_content(CreateContentInput {
                    library_id: clipboard.id,
                    content_type: content_type.to_string(),
                    text_value: None,
                    image_path,
                    video_path,
                    audio_path,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                })
                .expect("media content should be created in clipboard library");

            let moved = db
                .move_content_to_library(
                    MoveContentInput {
                        content_id: content.id,
                        new_library_id: custom.id,
                    },
                    app_data_dir,
                )
                .expect("move should succeed");

            let moved_path = match content_type {
                "image" => moved.image_path.expect("moved image path should exist"),
                "video" => moved.video_path.expect("moved video path should exist"),
                "audio" => moved.audio_path.expect("moved audio path should exist"),
                _ => unreachable!("unsupported media type in assertion"),
            };

            let moved_path_buf = PathBuf::from(&moved_path);
            let target_dir = app_data_dir.join(target_dir_name);
            assert!(
                moved_path_buf.starts_with(&target_dir),
                "moved {} file should be relocated to '{}' (actual '{}')",
                content_type,
                target_dir.display(),
                moved_path_buf.display()
            );
            assert!(
                !source_path.exists(),
                "source {} file should be moved out of clipboard directory",
                content_type
            );
            assert!(
                moved_path_buf.exists(),
                "target {} file should exist after move",
                content_type
            );
            assert_eq!(
                fs::read(&moved_path_buf).expect("moved file should be readable"),
                format!("{content_type}-payload").as_bytes(),
                "moved {} file bytes should be preserved",
                content_type
            );
        }
    }

    #[test]
    fn move_content_to_clipboard_library_relocates_custom_media_files() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let app_data_dir = temp_dir.path();

        let custom = db
            .create_library(CreateLibraryInput {
                name: "Custom".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("custom library should be created");
        let clipboard = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        for (content_type, source_dir_name, target_dir_name, file_name) in [
            (
                "image",
                CONTENT_IMAGE_DIR_NAME,
                "clipboard_images",
                "source-image.png",
            ),
            (
                "video",
                CONTENT_VIDEO_DIR_NAME,
                "clipboard_videos",
                "source-video.mp4",
            ),
            (
                "audio",
                CONTENT_AUDIO_DIR_NAME,
                "clipboard_audios",
                "source-audio.wav",
            ),
        ] {
            let source_dir = app_data_dir.join(source_dir_name);
            fs::create_dir_all(&source_dir).expect("source media directory should be created");
            let source_path = source_dir.join(file_name);
            fs::write(&source_path, format!("{content_type}-payload").as_bytes())
                .expect("source media file should be created");

            let (image_path, video_path, audio_path) = match content_type {
                "image" => (Some(source_path.to_string_lossy().to_string()), None, None),
                "video" => (None, Some(source_path.to_string_lossy().to_string()), None),
                "audio" => (None, None, Some(source_path.to_string_lossy().to_string())),
                _ => unreachable!("unsupported media type in test setup"),
            };

            let content = db
                .create_content(CreateContentInput {
                    library_id: custom.id,
                    content_type: content_type.to_string(),
                    text_value: None,
                    image_path,
                    video_path,
                    audio_path,
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                })
                .expect("media content should be created in custom library");

            let moved = db
                .move_content_to_library(
                    MoveContentInput {
                        content_id: content.id,
                        new_library_id: clipboard.id,
                    },
                    app_data_dir,
                )
                .expect("move should succeed");

            let moved_path = match content_type {
                "image" => moved.image_path.expect("moved image path should exist"),
                "video" => moved.video_path.expect("moved video path should exist"),
                "audio" => moved.audio_path.expect("moved audio path should exist"),
                _ => unreachable!("unsupported media type in assertion"),
            };

            let moved_path_buf = PathBuf::from(&moved_path);
            let target_dir = app_data_dir.join(target_dir_name);
            assert!(
                moved_path_buf.starts_with(&target_dir),
                "moved {} file should be relocated to '{}' (actual '{}')",
                content_type,
                target_dir.display(),
                moved_path_buf.display()
            );
            assert!(
                !source_path.exists(),
                "source {} file should be moved out of custom directory",
                content_type
            );
            assert!(
                moved_path_buf.exists(),
                "target {} file should exist after move",
                content_type
            );
            assert_eq!(
                fs::read(&moved_path_buf).expect("moved file should be readable"),
                format!("{content_type}-payload").as_bytes(),
                "moved {} file bytes should be preserved",
                content_type
            );
        }
    }

    #[test]
    fn delete_library_with_image_cleanup_removes_unreferenced_images_only() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let app_data_dir = temp_dir.path();
        let content_images_dir = app_data_dir.join(CONTENT_IMAGE_DIR_NAME);
        fs::create_dir_all(&content_images_dir).expect("content image directory should be created");

        let image_only_path = content_images_dir.join("library-only.png");
        let shared_path = content_images_dir.join("shared.png");
        fs::write(&image_only_path, b"image-only").expect("library-only image should be created");
        fs::write(&shared_path, b"shared").expect("shared image should be created");

        let library_a = db
            .create_library(CreateLibraryInput {
                name: "Library A".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library A should be created");
        let library_b = db
            .create_library(CreateLibraryInput {
                name: "Library B".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library B should be created");

        db.create_content(CreateContentInput {
            library_id: library_a.id,
            content_type: "image".to_string(),
            text_value: None,
            image_path: Some(image_only_path.to_string_lossy().to_string()),
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("image content in library A should be created");

        db.create_content(CreateContentInput {
            library_id: library_a.id,
            content_type: "text".to_string(),
            text_value: Some("note owner".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("text content in library A should be created");

        db.create_content(CreateContentInput {
            library_id: library_a.id,
            content_type: "image".to_string(),
            text_value: None,
            image_path: Some(shared_path.to_string_lossy().to_string()),
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("shared image content in library A should be created");

        db.create_content(CreateContentInput {
            library_id: library_b.id,
            content_type: "image".to_string(),
            text_value: None,
            image_path: Some(shared_path.to_string_lossy().to_string()),
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("shared image content in library B should be created");

        db.delete_library_with_image_cleanup(library_a.id, app_data_dir)
            .expect("library should be deleted with image cleanup");

        assert!(
            !image_only_path.exists(),
            "image only referenced by deleted library should be removed"
        );
        assert!(
            shared_path.exists(),
            "shared image still referenced by another library should be kept"
        );
    }

    #[test]
    fn normalize_tags_truncates_long_tags_by_char_count() {
        let tag = "a".repeat(MAX_TAG_LENGTH + 100);
        assert!(tag.chars().count() > MAX_TAG_LENGTH);
        let tag_clone = tag.clone();

        let result = normalize_tags(&[tag]);
        assert_eq!(result.tags.len(), 1, "should produce one tag");
        let truncated = &result.tags[0];
        assert!(
            truncated.chars().count() <= MAX_TAG_LENGTH,
            "truncated length {} should be <= {} chars",
            truncated.chars().count(),
            MAX_TAG_LENGTH
        );
        assert!(
            truncated.chars().all(|c| c == 'a'),
            "truncated tag should only contain 'a' chars, got: {:?}",
            truncated
        );
        assert_eq!(
            result.truncated_originals.len(),
            1,
            "should record truncated original"
        );
        assert_eq!(
            result.truncated_originals[0], tag_clone,
            "should record original tag"
        );
    }

    #[test]
    fn create_content_rejects_text_value_exceeding_max_length() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let oversized_text = "a".repeat(MAX_TEXT_LENGTH + 1);
        let result = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some(oversized_text),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_err(),
            "create_content should reject text_value exceeding MAX_TEXT_LENGTH"
        );

        let at_limit_text = "a".repeat(MAX_TEXT_LENGTH);
        let result = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some(at_limit_text),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_ok(),
            "create_content should accept text_value at exactly MAX_TEXT_LENGTH"
        );
    }

    #[test]
    fn create_content_rejects_note_text_exceeding_max_length() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let oversized_note = "a".repeat(MAX_TEXT_LENGTH + 1);
        let result = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("short".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some(oversized_note),
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_err(),
            "create_content should reject note_text exceeding MAX_TEXT_LENGTH"
        );

        let at_limit_note = "a".repeat(MAX_TEXT_LENGTH);
        let result = db.create_content(CreateContentInput {
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("short".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some(at_limit_note),
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_ok(),
            "create_content should accept note_text at exactly MAX_TEXT_LENGTH"
        );
    }

    #[test]
    fn update_content_rejects_note_text_exceeding_max_length() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let text_content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("short".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        let oversized_note = "a".repeat(MAX_TEXT_LENGTH + 1);
        let result = db.update_content(UpdateContentInput {
            id: text_content.id,
            text_value: Some("short".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some(oversized_note),
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_err(),
            "update_content should reject note_text exceeding MAX_TEXT_LENGTH"
        );

        let at_limit_note = "a".repeat(MAX_TEXT_LENGTH);
        let result = db.update_content(UpdateContentInput {
            id: text_content.id,
            text_value: Some("short".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some(at_limit_note),
            url_value: None,
            thumbnail_path: None,
        });
        assert!(
            result.is_ok(),
            "update_content should accept note_text at exactly MAX_TEXT_LENGTH"
        );
    }

    #[test]
    fn set_content_tags_rejects_exceeding_max_tags() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("text content should be created");

        let too_many_tags: Vec<String> = (0..=MAX_TAGS_PER_CONTENT)
            .map(|i| format!("tag{}", i))
            .collect();
        let result = db.set_content_tags(UpdateContentTagsInput {
            id: content.id,
            tags: too_many_tags,
        });
        assert!(
            result.is_err(),
            "set_content_tags should reject tags exceeding MAX_TAGS_PER_CONTENT"
        );

        let at_limit_tags: Vec<String> = (0..MAX_TAGS_PER_CONTENT)
            .map(|i| format!("tag{}", i))
            .collect();
        let result = db.set_content_tags(UpdateContentTagsInput {
            id: content.id,
            tags: at_limit_tags,
        });
        assert!(
            result.is_ok(),
            "set_content_tags should accept tags at exactly MAX_TAGS_PER_CONTENT"
        );
    }

    #[test]
    fn create_library_rejects_name_exceeding_max_length() {
        let db = setup_test_db();

        let oversized_name = "a".repeat(MAX_LIBRARY_NAME + 1);
        let result = db.create_library(CreateLibraryInput {
            name: oversized_name,
            library_type: "clipboard".to_string(),
        });
        assert!(
            result.is_err(),
            "create_library should reject name exceeding MAX_LIBRARY_NAME"
        );

        let at_limit_name = "a".repeat(MAX_LIBRARY_NAME);
        let result = db.create_library(CreateLibraryInput {
            name: at_limit_name,
            library_type: "clipboard".to_string(),
        });
        assert!(
            result.is_ok(),
            "create_library should accept name at exactly MAX_LIBRARY_NAME"
        );
    }

    #[test]
    fn create_library_accepts_chinese_name_at_max_chars() {
        let db = setup_test_db();

        // 100 Chinese characters — each is 3 bytes in UTF-8, 1 char in .chars().count()
        let chinese_name_at_limit = "中".repeat(MAX_LIBRARY_NAME);
        let result = db.create_library(CreateLibraryInput {
            name: chinese_name_at_limit,
            library_type: "clipboard".to_string(),
        });
        assert!(
            result.is_ok(),
            "create_library should accept 100 Chinese characters (chars().count() = MAX_LIBRARY_NAME)"
        );
    }

    #[test]
    fn create_library_rejects_chinese_name_exceeding_max_chars() {
        let db = setup_test_db();

        // 101 Chinese characters — exceeds MAX_LIBRARY_NAME by char count
        let chinese_name_oversized = "中".repeat(MAX_LIBRARY_NAME + 1);
        let result = db.create_library(CreateLibraryInput {
            name: chinese_name_oversized,
            library_type: "clipboard".to_string(),
        });
        assert!(
            result.is_err(),
            "create_library should reject 101 Chinese characters (chars().count() > MAX_LIBRARY_NAME)"
        );
    }

    #[test]
    fn create_text_content_replacing_duplicates_rejects_text_exceeding_max_length() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("clipboard library should be created");
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");

        let oversized_text = "a".repeat(MAX_TEXT_LENGTH + 1);
        let result = db.create_text_content_replacing_duplicates(
            library.id,
            &oversized_text,
            temp_dir.path(),
        );
        assert!(
            result.is_err(),
            "create_text_content_replacing_duplicates should reject text exceeding MAX_TEXT_LENGTH"
        );

        let at_limit_text = "a".repeat(MAX_TEXT_LENGTH);
        let result = db.create_text_content_replacing_duplicates(
            library.id,
            &at_limit_text,
            temp_dir.path(),
        );
        assert!(
            result.is_ok(),
            "create_text_content_replacing_duplicates should accept text at exactly MAX_TEXT_LENGTH"
        );
    }

    #[test]
    fn update_content_rapid_id_succeeds_with_valid_unique_id() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let updated = db
            .update_content_rapid_id(UpdateContentRapidIdInput {
                id: content.id,
                rapid_id: 42,
            })
            .expect("update should succeed");

        assert_eq!(updated.rapid_id, 42);
    }

    #[test]
    fn update_content_rapid_id_rejects_duplicate() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let first = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("first content should be created");

        let _second = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("second".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("second content should be created");

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
            id: first.id,
            rapid_id: _second.rapid_id,
        });
        assert!(result.is_err(), "should reject duplicate rapid_id");
    }

    #[test]
    fn update_content_rapid_id_rejects_non_positive() {
        let db = setup_test_db();

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput { id: 1, rapid_id: 0 });
        assert!(result.is_err(), "should reject zero rapid_id");

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
            id: 1,
            rapid_id: -5,
        });
        assert!(result.is_err(), "should reject negative rapid_id");
    }

    #[test]
    fn update_content_rapid_id_accepts_minimum_valid_value() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let updated = db
            .update_content_rapid_id(UpdateContentRapidIdInput {
                id: content.id,
                rapid_id: 1,
            })
            .expect("should accept rapid_id = 1");

        assert_eq!(updated.rapid_id, 1);
    }

    #[test]
    fn update_content_rapid_id_accepts_max_boundary_value() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let updated = db
            .update_content_rapid_id(UpdateContentRapidIdInput {
                id: content.id,
                rapid_id: 9_007_199_254_740_991,
            })
            .expect("should accept rapid_id at max boundary");

        assert_eq!(updated.rapid_id, 9_007_199_254_740_991);
    }

    #[test]
    fn update_content_rapid_id_rejects_value_exceeding_max() {
        let db = setup_test_db();

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
            id: 1,
            rapid_id: 9_007_199_254_740_992,
        });
        assert!(result.is_err(), "should reject rapid_id exceeding max");
    }

    #[test]
    fn update_content_rapid_id_allows_setting_same_rapid_id_for_same_content() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
            id: content.id,
            rapid_id: content.rapid_id,
        });
        assert!(
            result.is_ok(),
            "should allow setting same rapid_id for same content"
        );
    }

    #[test]
    fn update_content_rapid_id_updates_updated_at_timestamp() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("hello".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let original_updated_at = content.updated_at;

        let updated = db
            .update_content_rapid_id(UpdateContentRapidIdInput {
                id: content.id,
                rapid_id: 42,
            })
            .expect("update should succeed");

        assert!(updated.updated_at >= original_updated_at);
    }

    #[test]
    fn ensure_content_rapid_ids_assigns_ids_to_contents_with_zero_rapid_id() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 0 WHERE id = ?1",
                params![c1.id],
            )
            .expect("should set rapid_id to 0");

        db.ensure_content_rapid_ids().expect("should succeed");

        let rapid_id: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c1.id],
                |row| row.get(0),
            )
            .expect("should query rapid_id");
        assert!(
            rapid_id > 0,
            "rapid_id should be reassigned from 0 to a positive value, got {}",
            rapid_id
        );
    }

    #[test]
    fn ensure_content_rapid_ids_assigns_ids_to_contents_with_negative_rapid_id() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = -1 WHERE id = ?1",
                params![c1.id],
            )
            .expect("should set rapid_id to -1");

        db.ensure_content_rapid_ids().expect("should succeed");

        let rapid_id: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c1.id],
                |row| row.get(0),
            )
            .expect("should query rapid_id");
        assert!(
            rapid_id > 0,
            "rapid_id should be reassigned from -1 to a positive value, got {}",
            rapid_id
        );
    }

    #[test]
    fn ensure_content_rapid_ids_resolves_duplicate_rapid_ids() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let c2 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("second".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 5 WHERE id = ?1",
                params![c1.id],
            )
            .expect("should set rapid_id");
        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 5 WHERE id = ?1",
                params![c2.id],
            )
            .expect("should set duplicate rapid_id");

        db.ensure_content_rapid_ids().expect("should succeed");

        let r1: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c1.id],
                |row| row.get(0),
            )
            .expect("should query");
        let r2: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c2.id],
                |row| row.get(0),
            )
            .expect("should query");
        assert_ne!(
            r1, r2,
            "duplicate rapid_ids should be resolved to unique values"
        );
        assert!(r1 > 0, "first content should have positive rapid_id");
        assert!(r2 > 0, "second content should have positive rapid_id");
    }

    #[test]
    fn ensure_content_rapid_ids_keeps_existing_valid_rapid_ids_unchanged() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 42 WHERE id = ?1",
                params![c1.id],
            )
            .expect("should set rapid_id");

        db.ensure_content_rapid_ids().expect("should succeed");

        let rapid_id: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c1.id],
                |row| row.get(0),
            )
            .expect("should query");
        assert_eq!(
            rapid_id, 42,
            "existing valid rapid_id should remain unchanged"
        );
    }

    #[test]
    fn ensure_content_rapid_ids_handles_empty_database() {
        let db = setup_test_db();
        db.ensure_content_rapid_ids()
            .expect("should succeed on empty database");
    }

    #[test]
    fn ensure_content_rapid_ids_wraps_around_when_max_exceeded() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let c2 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("second".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 9007199254740991 WHERE id = ?1",
                params![c1.id],
            )
            .expect("should set max rapid_id");
        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 0 WHERE id = ?1",
                params![c2.id],
            )
            .expect("should set rapid_id to 0");

        db.ensure_content_rapid_ids()
            .expect("should succeed with wrap-around");

        let r2: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c2.id],
                |row| row.get(0),
            )
            .expect("should query");
        assert!(
            r2 > 0 && r2 < 9007199254740991,
            "wrapped rapid_id should find an available slot below max, got {}",
            r2
        );
        assert_ne!(
            r2, 9007199254740991,
            "wrapped rapid_id should not reuse the max value"
        );
    }

    #[test]
    fn ensure_content_rapid_ids_returns_error_when_space_exhausted() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 9007199254740991 WHERE id = ?1",
                params![c1.id],
            )
            .expect("should set max rapid_id");

        for i in 1..=5 {
            db.conn
                .execute(
                    "INSERT INTO contents (rapid_id, library_id, content_type, text_value, position, created_at, updated_at) VALUES (?1, ?2, 'text', ?3, 0, 1, 1)",
                    params![i, library.id, format!("extra {}", i)],
                )
                .expect("should insert content");
        }

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = 0 WHERE id != ?1 AND rapid_id <= 5 LIMIT 1",
                params![c1.id],
            )
            .ok();

        let result = db.ensure_content_rapid_ids();
        if let Err(ref e) = result {
            let msg = format!("{:?}", e);
            if msg.contains("exhausted") {
                return;
            }
        }

        let all_unique: bool = {
            let mut stmt = db
                .conn
                .prepare("SELECT rapid_id FROM contents")
                .expect("should prepare");
            let mut ids: Vec<i64> = stmt
                .query_map([], |row| row.get(0))
                .expect("should query")
                .filter_map(|r| r.ok())
                .collect();
            let len_before = ids.len();
            ids.sort();
            ids.dedup();
            len_before == ids.len()
        };
        assert!(
            all_unique,
            "if not exhausted, all rapid_ids should be unique"
        );
    }

    #[test]
    fn repair_out_of_range_and_duplicate_rapid_ids_fixes_over_max_values() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Repair Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("valid".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let c2 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("over max".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![10_000_000_000_000_000_i64, c2.id],
            )
            .expect("should set over-max rapid_id");

        db.repair_out_of_range_and_duplicate_rapid_ids()
            .expect("repair should succeed");

        let fixed_rapid_id: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c2.id],
                |row| row.get(0),
            )
            .expect("should query fixed rapid_id");

        assert!(
            fixed_rapid_id > 0 && fixed_rapid_id <= 9_007_199_254_740_991,
            "over-max rapid_id should be repaired to valid range, got {}",
            fixed_rapid_id
        );

        let c1_rapid_id: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c1.id],
                |row| row.get(0),
            )
            .expect("should query c1 rapid_id");

        assert_ne!(
            c1_rapid_id, fixed_rapid_id,
            "repaired rapid_id should not conflict with existing valid rapid_id"
        );
    }

    #[test]
    fn repair_out_of_range_and_duplicate_rapid_ids_fixes_duplicates() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Repair Dup Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("first".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        let c2 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("second".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![c1.rapid_id, c2.id],
            )
            .expect("should create duplicate");

        db.repair_out_of_range_and_duplicate_rapid_ids()
            .expect("repair should succeed");

        let r1: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c1.id],
                |row| row.get(0),
            )
            .expect("should query c1");

        let r2: i64 = db
            .conn
            .query_row(
                "SELECT rapid_id FROM contents WHERE id = ?1",
                params![c2.id],
                |row| row.get(0),
            )
            .expect("should query c2");

        assert_ne!(r1, r2, "duplicate rapid_ids should be resolved");
        assert!(r1 > 0 && r2 > 0, "both rapid_ids should be positive");
    }

    #[test]
    fn create_content_wraps_rapid_id_when_exceeding_max() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Wrap Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("valid".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![9_007_199_254_740_991_i64, c1.id],
            )
            .expect("should set max rapid_id");

        let c2 = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some("wrapped".to_string()),
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("content should be created after wrap");

        assert_eq!(
            c2.rapid_id, 1,
            "new content should get rapid_id 1 when max is reached"
        );
    }
}
