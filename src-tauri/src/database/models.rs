use serde::{Deserialize, Serialize};

use super::content_type::ContentType;
use super::library_type::LibraryType;
use super::types::{ContentId, LibraryId};

/// Library represents a collection of content items
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub id: LibraryId,
    pub name: String,
    pub library_type: LibraryType,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Content represents a single content item within a library
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Content {
    pub id: ContentId,
    pub rapid_id: i64,
    pub library_id: LibraryId,
    pub content_type: ContentType,
    pub text_value: Option<String>,
    pub file_path: Option<String>,
    pub note_text: Option<String>,
    pub tags: Vec<String>,
    pub is_starred: bool,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
    pub rapid_alias: Option<String>,
}

/// Lightweight content ID for deletion operations.
/// Used internally by get_oldest_content_ids for query mapping.
#[derive(Debug, Clone)]
pub(crate) struct ContentIdOnly {
    pub id: ContentId,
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
    pub library_type: LibraryType,
}

/// Input type for updating a library
#[derive(Debug, Deserialize)]
pub struct UpdateLibraryInput {
    pub id: LibraryId,
    pub name: String,
}

/// Input type for updating library position
#[derive(Debug, Deserialize)]
pub struct UpdateLibraryPositionInput {
    pub id: LibraryId,
    pub position: i64,
}

/// Input type for creating new content
#[derive(Debug, Deserialize)]
pub struct CreateContentInput {
    pub library_id: LibraryId,
    pub content_type: String, // Accept string for API compatibility, validated internally
    pub text_value: Option<String>,
    pub file_path: Option<String>,
    pub note_text: Option<String>,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
    #[serde(default)]
    pub rapid_alias: Option<String>,
}

/// Input type for updating content
#[derive(Debug, Deserialize)]
pub struct UpdateContentInput {
    pub id: ContentId,
    pub text_value: Option<String>,
    pub file_path: Option<String>,
    pub note_text: Option<String>,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
}

/// Input type for updating content tags
#[derive(Debug, Deserialize)]
pub struct UpdateContentTagsInput {
    pub id: ContentId,
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct SetContentTagsResult {
    pub content: Content,
    pub truncated_tags: Vec<String>,
}

/// Input type for persisting a user-selected file to app data storage
#[derive(Debug, Deserialize)]
pub struct SaveContentFileInput {
    pub file_name: Option<String>,
    pub bytes: Vec<u8>,
}

/// Input type for reading a persisted content file as data URL
#[derive(Debug, Deserialize)]
pub struct ReadContentFileDataUrlInput {
    pub file_path: String,
}

/// Input type for updating content position
#[derive(Debug, Deserialize)]
pub struct UpdateContentPositionInput {
    pub id: ContentId,
    pub position: i64,
}

/// Item type for batch content position updates
#[derive(Debug, Deserialize)]
pub struct ContentPositionUpdateItem {
    pub id: ContentId,
    pub position: i64,
}

/// Input type for batch updating content positions in one library
#[derive(Debug, Deserialize)]
pub struct UpdateContentPositionsInput {
    pub library_id: LibraryId,
    pub positions: Vec<ContentPositionUpdateItem>,
}

/// Input type for updating content starred status
#[derive(Debug, Deserialize)]
pub struct UpdateContentStarredInput {
    pub id: ContentId,
    pub is_starred: bool,
}

/// Input type for updating content Rapid ID
#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidIdInput {
    pub id: ContentId,
    pub rapid_id: i64,
}

/// Input type for updating content Rapid Alias
#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidAliasInput {
    pub id: ContentId,
    pub rapid_alias: Option<String>,
}

/// Input type for moving content to another library
#[derive(Debug, Deserialize)]
pub struct MoveContentInput {
    pub content_id: ContentId,
    pub new_library_id: LibraryId,
}

/// Input type for fetching contents across multiple libraries
#[derive(Debug, Deserialize)]
pub struct GetContentsBulkInput {
    pub library_ids: Vec<LibraryId>,
}

/// Input type for atomically replacing content media
#[derive(Debug, Deserialize)]
pub struct ReplaceContentMediaInput {
    pub content_id: ContentId,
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
    pub id: ContentId,
    pub thumbnail_path: Option<String>,
}

/// Input type for saving a file path reference (without copying the file).
/// Validates the path exists and returns its canonical absolute path.
#[derive(Debug, Deserialize)]
pub struct SaveContentFilePathInput {
    pub file_path: String,
}

/// File metadata returned by `get_file_info`.
#[derive(Debug, Serialize)]
pub struct FileInfo {
    pub size: u64,
}

/// A single advisory warning produced by probing a video file's codec.
/// `code` is a stable machine identifier; `message` is a user-facing string.
#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeWarning {
    pub code: String,
    pub message: String,
}

/// Collection of warnings returned by `probe_video_codec`. Empty means
/// either the file was not a probeable video, or no compatibility issues
/// were detected.
#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeWarnings {
    pub warnings: Vec<VideoProbeWarning>,
}

/// Input for `generate_video_thumbnail`: absolute path to a video file.
#[derive(Debug, Clone, Deserialize)]
pub struct GenerateVideoThumbnailInput {
    pub video_path: String,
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
