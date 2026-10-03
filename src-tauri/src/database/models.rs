use serde::{Deserialize, Serialize};

use super::content_type::ContentType;
use super::library_type::LibraryType;

/// Database row ID for libraries.
pub type LibraryId = i64;

/// Database row ID for content records.
pub type ContentId = i64;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Library {
    pub id: LibraryId,
    pub name: String,
    pub library_type: LibraryType,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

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

#[derive(Debug, Deserialize)]
pub struct CreateLibraryInput {
    pub name: String,
    pub library_type: LibraryType,
}

#[derive(Debug, Deserialize)]
pub struct UpdateLibraryInput {
    pub id: LibraryId,
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateLibraryPositionInput {
    pub id: LibraryId,
    pub position: i64,
}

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

#[derive(Debug, Deserialize)]
pub struct UpdateContentInput {
    pub id: ContentId,
    pub text_value: Option<String>,
    pub file_path: Option<String>,
    pub note_text: Option<String>,
    pub url_value: Option<String>,
    pub thumbnail_path: Option<String>,
}

/// Complete edit-modal draft, committed as one transaction.
#[derive(Debug, Deserialize)]
pub struct EditContentInput {
    #[serde(flatten)]
    pub fields: UpdateContentInput,
    pub tags: Vec<String>,
    pub rapid_alias: Option<String>,
}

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

#[derive(Debug, Deserialize)]
pub struct ReadContentFileDataUrlInput {
    pub file_path: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContentPositionInput {
    pub id: ContentId,
    pub position: i64,
}

#[derive(Debug, Deserialize)]
pub struct ContentPositionUpdateItem {
    pub id: ContentId,
    pub position: i64,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContentPositionsInput {
    pub library_id: LibraryId,
    pub positions: Vec<ContentPositionUpdateItem>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContentStarredInput {
    pub id: ContentId,
    pub is_starred: bool,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidIdInput {
    pub id: ContentId,
    pub rapid_id: i64,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidAliasInput {
    pub id: ContentId,
    pub rapid_alias: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TransferContentsInput {
    pub content_ids: Vec<ContentId>,
    pub new_library_id: LibraryId,
}

#[derive(Debug, Serialize)]
pub struct LibraryContentsSnapshot {
    pub library_id: LibraryId,
    pub contents: Vec<Content>,
}

#[derive(Debug, Serialize)]
pub struct TransferContentsResult {
    pub moved_content_ids: Vec<ContentId>,
    pub affected_libraries: Vec<LibraryContentsSnapshot>,
    pub content_id_watermark: ContentId,
}

#[derive(Debug, Deserialize)]
pub struct GetContentsBulkInput {
    pub library_ids: Vec<LibraryId>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContentThumbnailInput {
    pub id: ContentId,
    pub thumbnail_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SaveContentFilePathInput {
    pub file_path: String,
}

#[derive(Debug, Serialize)]
pub struct FileInfo {
    pub size: u64,
}

/// `code` is a stable machine identifier; `message` is a user-facing string.
#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeWarning {
    pub code: String,
    pub message: String,
}

/// Empty means the file was not a probeable video, or no issues were detected.
#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeWarnings {
    pub warnings: Vec<VideoProbeWarning>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GenerateVideoThumbnailInput {
    pub video_path: String,
}

#[derive(Debug, Deserialize)]
pub struct SaveLicenseWithInstanceInput {
    pub license_key: String,
    pub machine_code: String,
    pub instance_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateLicenseValidationInput {
    pub is_active: bool,
    pub last_validated_at: i64,
}

#[derive(Debug, Deserialize)]
pub struct SetSettingInput {
    pub key: String,
    pub value: String,
}
